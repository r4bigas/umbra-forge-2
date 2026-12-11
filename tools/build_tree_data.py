# -*- coding: utf-8 -*-
"""Convert Path of Building 2's TreeData (tree.lua + *.dds.zst sprite arrays) into the JSON + WebP bundle
the Umbra Forge 2 web planner reads (assets/tree/).

Usage: python -I tools/build_tree_data.py --poe2 1_0

Source: %APPDATA%/Path of Building Community (PoE2)/TreeData/<ver>/ (POB_DIR overrides the PoB2 folder).
A file under app/engine/overrides/TreeData/<ver>/ wins over the install's (patch day: drop PoB2's dev-branch
TreeData there; the engine itself only reads overrides while overrides/VERSION is newer than the install).
Only files are read from the PoB2 folder; no code from it is run.

Sprites: every .dds.zst is a DX10 texture array (BC1, BC7 or RGBA8). Each array becomes one WebP sheet with its
layers on a grid, or one WebP per layer when the grid would be too large. tree.json "sprites" maps sheet ->
{file, w, h, zoom, coords: {assetName: [x, y, w, h]}}; zoom is output pixels per tree unit (PoB2 draws an asset
at 2 tree units per source pixel unless the node type gives a size), so downscaled arrays carry a smaller zoom.
Needs: python -m pip install zstandard pillow texture2ddecoder
"""
import json
import math
import os
import re
import shutil
import struct
import sys

import texture2ddecoder
import zstandard
from PIL import Image

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
POB = os.environ.get('POB_DIR') or os.path.join(os.environ.get('APPDATA', ''), 'Path of Building Community (PoE2)')
if '--poe2' not in sys.argv or sys.argv.index('--poe2') + 1 >= len(sys.argv):
    sys.exit('usage: python -I tools/build_tree_data.py --poe2 <tree version, e.g. 0_5>')
VERSION = sys.argv[sys.argv.index('--poe2') + 1]
SRC_DIRS = [os.path.join(ROOT, 'app', 'engine', 'overrides', 'TreeData', VERSION), os.path.join(POB, 'TreeData', VERSION)]
OUT = os.path.join(ROOT, 'assets', 'tree')

# Output scale per array (1 = source pixels). PoB2 draws these large art layers far below their source size
# at its default zoom, so they are downscaled to keep the bundle small. Arrays not listed are skipped:
# oils (anoint tooltips), legion icons/abyss circle (timeless jewel art, not drawn by the planner).
SCALE = {
    'skills': 1, 'skills-disabled': 1, 'group-background': 1, 'jewel-sockets': 1, 'background': 1,
    'ascendancy-background_1500_1500': 0.5, 'ascendancy-background_4000_4000': 0.25,
    'mastery-active-effect': 0.5,
}
MAX_SHEET = 4096  # larger grids are written one file per layer
# Trees from 1_0 on ship WebP sheets with pixel coordinates (tree.lua "spriteCoords") instead of DDS arrays.
# Output scale per sheet stem ("background-witch" matches "background-"); sheets not listed are skipped.
SCALE_WEBP = {'skills': 1, 'frame': 1, 'background': 1, 'group-background': 0.5, 'background-': 0.5,
              'mastery-effect-active': 1}


def src(name):
    for d in SRC_DIRS:
        p = os.path.join(d, name)
        if os.path.exists(p):
            return p
    return None


TOKEN = re.compile(r'\s*(?:(\{)|(\})|(,)|(=)|\[\s*("(?:[^"\\]|\\.)*"|-?\d+(?:\.\d+)?)\s*\]|("(?:[^"\\]|\\.)*")|(-?\d+(?:\.\d+)?(?:[eE][-+]?\d+)?)|(true|false|nil)|([A-Za-z_]\w*))', re.S)


def parse_lua(text):
    """Minimal parser for the Lua table literals PoB ships (return { ... })."""
    text = re.sub(r'--[^\n]*', '', text)
    text = text[text.index('{'):]
    pos = 0

    def tok():
        nonlocal pos
        m = TOKEN.match(text, pos)
        if not m:
            if text[pos:].strip() == '':
                return None
            raise ValueError("bad token at %d: %r" % (pos, text[pos:pos + 40]))
        pos = m.end()
        return m

    lua_esc = {'n': '\n', 't': '\t', 'r': '\r', 'a': '\a', 'b': '\b', 'f': '\f', 'v': '\v', '\\': '\\', '"': '"', "'": "'", '\n': '\n'}

    def lua_str(s):
        # Lua escapes, not JSON's: \' and decimal \ddd also appear in PoB's tree.lua
        return re.sub(r'\\(\d{1,3}|.)', lambda m: chr(int(m.group(1))) if m.group(1).isdigit() else lua_esc.get(m.group(1), m.group(1)), s[1:-1], flags=re.S)

    def value(m):
        if m.group(1):
            return table()
        if m.group(6):
            return lua_str(m.group(6))
        if m.group(7):
            v = m.group(7)
            return float(v) if ('.' in v or 'e' in v.lower()) else int(v)
        if m.group(8):
            return {'true': True, 'false': False, 'nil': None}[m.group(8)]
        raise ValueError("unexpected value at %d" % pos)

    def table():
        arr, obj = [], {}
        while True:
            m = tok()
            if m.group(2):
                break
            if m.group(3):
                continue
            key = None
            if m.group(5):
                k = m.group(5)
                key = lua_str(k) if k.startswith('"') else k
                assert tok().group(4)
            elif m.group(9):
                eq = tok()
                if not (eq and eq.group(4)):
                    raise ValueError("bare identifier at %d" % pos)
                key = m.group(9)
            if key is not None:
                obj[str(key)] = value(tok())
            else:
                arr.append(value(m))
        if obj and arr:
            for i, v in enumerate(arr):
                obj[str(i + 1)] = v
            return obj
        return obj if obj else arr

    return value(tok())


def as_list(v):
    """Lua arrays written with explicit [n]= keys parse as dicts; return them in index order."""
    if isinstance(v, dict):
        return [v[k] for k in sorted(v, key=int)]
    return v or []


# ---------------------------------------------------------------- DDS
DXGI = {71: ('bc1', 8), 72: ('bc1', 8), 98: ('bc7', 16), 99: ('bc7', 16), 28: ('rgba', 4), 29: ('rgba', 4), 87: ('bgra', 4)}


def dds_layers(path):
    """Mip 0 of every array layer of a zstd-compressed DX10 DDS, as RGBA PIL images."""
    with open(path, 'rb') as f:
        raw = zstandard.ZstdDecompressor().stream_reader(f).read()
    magic, _, _, h, w, _, _, mips = struct.unpack_from('<4sIIIIIII', raw, 0)
    if magic != b'DDS ' or raw[84:88] != b'DX10':
        raise ValueError('%s: not a DX10 DDS' % path)
    fmt, _, _, count, _ = struct.unpack_from('<IIIII', raw, 128)
    if fmt not in DXGI:
        raise ValueError('%s: unsupported DXGI format %d' % (path, fmt))
    kind, unit = DXGI[fmt]
    mips = max(mips, 1)

    def level_size(lw, lh):
        if kind in ('bc1', 'bc7'):
            return ((lw + 3) // 4) * ((lh + 3) // 4) * unit
        return lw * lh * unit

    slice_size = sum(level_size(max(1, w >> i), max(1, h >> i)) for i in range(mips))
    out = []
    for i in range(count):
        off = 148 + i * slice_size
        data = raw[off:off + level_size(w, h)]
        if kind == 'bc1':
            img = Image.frombytes('RGBA', (w, h), texture2ddecoder.decode_bc1(data, w, h), 'raw', 'BGRA')
        elif kind == 'bc7':
            img = Image.frombytes('RGBA', (w, h), texture2ddecoder.decode_bc7(data, w, h), 'raw', 'BGRA')
        else:
            img = Image.frombytes('RGBA', (w, h), data, 'raw', 'BGRA' if kind == 'bgra' else 'RGBA')
        out.append(img)
    return out


def dim(img):
    # PoB2 draws unallocated node icons with LessLuminance(): colour (0.5, 0.5, 0.5); baked here so the
    # canvas draws them without a per-draw filter. PoB2's skills-disabled arrays are byte copies of skills.
    r, g, b, a = img.split()
    half = lambda c: c.point(lambda v: v // 2)
    return Image.merge('RGBA', (half(r), half(g), half(b), a))


def save_webp(img, path, lossless=False):
    img.save(path, 'WEBP', lossless=lossless, quality=92, alpha_quality=100, method=6)


def build_sheets(dds_coords):
    sprites = {}
    for fname, names in sorted(dds_coords.items()):
        stem = fname[:-len('.dds.zst')]
        scale = next((v for k, v in SCALE.items() if stem == k or stem.startswith(k + '_')), None)
        if scale is None:
            continue
        path = src(fname)
        if not path:
            print('missing sheet', fname)
            continue
        layers = dds_layers(path)
        if stem.startswith('skills-disabled'):
            layers = [dim(l) for l in layers]
        lw, lh = layers[0].size
        ow, oh = max(1, round(lw * scale)), max(1, round(lh * scale))
        if scale != 1:
            layers = [l.resize((ow, oh), Image.LANCZOS) for l in layers]
        cols = math.ceil(math.sqrt(len(layers)))
        rows = math.ceil(len(layers) / cols)
        zoom = scale / 2  # output px per tree unit (PoB2: 2 tree units per source px)
        by_layer = {}
        for name, idx in names.items():
            by_layer.setdefault(int(idx) - 1, []).append(name)
        if cols * ow <= MAX_SHEET and rows * oh <= MAX_SHEET:
            sheet = Image.new('RGBA', (cols * ow, rows * oh))
            for i, l in enumerate(layers):
                sheet.paste(l, ((i % cols) * ow, (i // cols) * oh))
            save_webp(sheet, os.path.join(OUT, stem + '.webp'))
            sprites[stem] = {'file': stem + '.webp', 'w': sheet.width, 'h': sheet.height, 'zoom': zoom,
                             'coords': {n: [(i % cols) * ow, (i // cols) * oh, ow, oh] for i, ns in by_layer.items() for n in ns}}
        else:
            for i, ns in by_layer.items():
                key = '%s-%d' % (stem, i + 1)
                save_webp(layers[i], os.path.join(OUT, key + '.webp'))
                sprites[key] = {'file': key + '.webp', 'w': ow, 'h': oh, 'zoom': zoom, 'coords': {n: [0, 0, ow, oh] for n in ns}}
        print('sheet', stem, len(layers), 'layers', '%dx%d' % (ow, oh))
    return sprites


def build_webp_sheets(sprite_coords):
    """1_0+ trees: each WebP sheet is copied (downscaled per SCALE_WEBP) with its coords; "skills" also gets the
    dimmed "skills-disabled" copy the planner draws unallocated icons with (PoB2 dims them at draw time)."""
    sprites = {}
    for fname, names in sorted(sprite_coords.items()):
        stem = fname.rsplit('.', 1)[0]
        scale = SCALE_WEBP.get(stem)
        if scale is None:
            scale = next((v for k, v in SCALE_WEBP.items() if k.endswith('-') and stem.startswith(k)), None)
        if scale is None:
            continue
        path = src(fname)
        if not path:
            print('missing sheet', fname)
            continue
        img = Image.open(path).convert('RGBA')
        if scale != 1:
            img = img.resize((max(1, round(img.width * scale)), max(1, round(img.height * scale))), Image.LANCZOS)
        coords = {n: [round(c['x'] * scale), round(c['y'] * scale), max(1, round(c['w'] * scale)), max(1, round(c['h'] * scale))]
                  for n, c in names.items()}
        zoom = scale / 2  # output px per tree unit (PoB2: 2 tree units per source px)
        outputs = [(stem, img)] + ([('skills-disabled', dim(img))] if stem == 'skills' else [])
        for key, sheet in outputs:
            save_webp(sheet, os.path.join(OUT, key + '.webp'))
            sprites[key] = {'file': key + '.webp', 'w': sheet.width, 'h': sheet.height, 'zoom': zoom, 'coords': coords}
        print('sheet', stem, len(names), 'assets', '%dx%d' % img.size)
    return sprites


def write_rings(dds_coords):
    """Jewel radius ring art: PoB2's Assets/Shaded*Ring PNGs plus the timeless jewel circles (legion_564 array)."""
    rings = os.path.join(OUT, 'rings')
    os.makedirs(rings, exist_ok=True)
    for name in ('ShadedInnerRing', 'ShadedInnerRingFlipped', 'ShadedOuterRing', 'ShadedOuterRingFlipped'):
        p = os.path.join(POB, 'Assets', name + '.png')
        if os.path.exists(p):
            save_webp(Image.open(p).convert('RGBA'), os.path.join(rings, name.lower() + '.webp'))
    for fname, names in dds_coords.items():
        if fname.startswith('legion_564_564') and src(fname):
            layers = dds_layers(src(fname))
            for name, idx in names.items():
                base = name.rsplit('/', 1)[-1].replace('.dds', '').lower()
                save_webp(layers[int(idx) - 1], os.path.join(rings, base + '.webp'))


# ---------------------------------------------------------------- tree
KEEP = ('name', 'icon', 'stats', 'reminderText', 'flavourText', 'group', 'orbit', 'orbitIndex', 'isNotable', 'isKeystone',
        'isJewelSocket', 'ascendancyName', 'isAscendancyStart', 'isMultipleChoice', 'isMultipleChoiceOption', 'isAttribute',
        'options', 'isSwitchable', 'isFreeAllocate', 'containJewelSocket', 'noRadius', 'connectionArt')


def quest_points():
    """Weapon-set quest points PoB2 adds to the 99 level points (Build.lua: usedMax = 99 + maxWeaponSets)."""
    p = os.path.join(POB, 'Data', 'QuestRewards.lua')
    with open(p, encoding='utf-8') as f:
        return sum(int(n) for n in re.findall(r'\["questPoints"\]\s*=\s*(\d+)', f.read()))


def main():
    path = src('tree.lua')
    if not path:
        sys.exit('no tree.lua for %s in %s' % (VERSION, SRC_DIRS))
    with open(path, encoding='utf-8') as f:
        tree = parse_lua(f.read())
    # Everything is rebuilt except rings/: 1_0+ trees ship no timeless jewel circle art, so the last one is kept.
    os.makedirs(OUT, exist_ok=True)
    for entry in os.listdir(OUT):
        p = os.path.join(OUT, entry)
        if entry == 'rings':
            continue
        if os.path.isdir(p):
            shutil.rmtree(p)
        else:
            os.remove(p)
    dds = tree.get('ddsCoords') or {}
    if not isinstance(dds, dict):
        dds = {}  # an empty Lua table parses as a list

    # PoB2 keys classes by integerId (the build's classId); the bundle keeps them dense, in that order
    classes = sorted(as_list(tree['classes']), key=lambda c: c['integerId'])
    for c in classes:
        c['ascendancies'] = as_list(c.get('ascendancies'))
    class_index = {c['name']: i for i, c in enumerate(classes)}

    nodes = {}
    for nid, node in tree['nodes'].items():
        if nid == 'root':
            continue
        n = {k: node[k] for k in KEEP if k in node and node[k] not in ([], {}, None)}
        for k in ('stats', 'reminderText', 'flavourText'):
            if k in n:
                n[k] = as_list(n[k])
        conns = as_list(node.get('connections'))
        if conns:
            n['out'] = [c['id'] for c in conns]
            arcs = {str(c['id']): c['orbit'] for c in conns if c.get('orbit')}
            if arcs:
                n['arcs'] = arcs  # connection drawn as an arc of orbitRadii[|orbit|]; the sign picks the side
        if node.get('classesStart'):
            # start nodes list PoE1 and PoE2 class names (e.g. "Shadow", "Monk"); keep the ones this tree has
            n['classStarts'] = [class_index[c] for c in as_list(node['classesStart']) if c in class_index]
        if node.get('nodeOverlay'):
            n['overlay'] = node['nodeOverlay']
        if node.get('activeEffectImage'):
            n['effect'] = node['activeEffectImage']
        if node.get('isOnlyImage'):
            n['deco'] = True  # group emblem: art only, never linked or allocated
        if node.get('unlockConstraint'):
            n['unlock'] = as_list(node['unlockConstraint'].get('nodes'))  # shown and usable once these are allocated
        nodes[nid] = n

    groups = {}
    for gid, g in (tree['groups'].items() if isinstance(tree['groups'], dict) else enumerate(tree['groups'], 1)):
        if not g:
            continue
        groups[str(gid)] = {'x': round(g['x'], 2), 'y': round(g['y'], 2), 'orbits': as_list(g.get('orbits')),
                            'bg': g.get('background'), 'proxy': g.get('isProxy', False), 'nodes': as_list(g.get('nodes'))}

    c = tree['constants']
    bundle = {
        'game': 'poe2',
        'version': VERSION.replace('_', '.'),
        'classes': classes,
        'groups': groups,
        'nodes': nodes,
        'bounds': [tree['min_x'], tree['min_y'], tree['max_x'], tree['max_y']],
        'constants': {'orbitRadii': as_list(c['orbitRadii']), 'skillsPerOrbit': as_list(c['skillsPerOrbit']),
                      'orbitAnglesByOrbit': [as_list(a) for a in as_list(c['orbitAnglesByOrbit'])]},
        'points': {'totalPoints': 99 + quest_points(), 'ascendancyPoints': 8},
        'jewelSlots': as_list(tree.get('jewelSlots')),
        'nodeOverlay': tree['nodeOverlay'],
        'sprites': {**build_sheets(dds), **build_webp_sheets(tree.get('spriteCoords') or {})},
    }
    write_rings(dds)
    with open(os.path.join(OUT, 'tree.json'), 'w', encoding='utf-8') as f:
        json.dump(bundle, f, ensure_ascii=False, separators=(',', ':'))
    print('nodes', len(nodes), 'groups', len(groups), 'sheets', len(bundle['sprites']), 'points', bundle['points'])
    build_gems_and_stats()


def build_gems_and_stats():
    """Gem colours (by attribute requirement) and PoB's sidebar stat labels."""
    with open(os.path.join(POB, 'Data', 'Gems.lua'), encoding='utf-8') as f:
        text = f.read()
    gems = {}
    for m in re.finditer(r'name = "([^"]+)",.*?tagString = "([^"]*)",\s*reqStr = (\d+),\s*reqDex = (\d+),\s*reqInt = (\d+)', text, re.S):
        name, tags, s, d, i = m.group(1), m.group(2), int(m.group(3)), int(m.group(4)), int(m.group(5))
        top = max(s, d, i)
        color = 'w' if top == 0 else ('r' if s == top else 'g' if d == top else 'b')
        gems[name] = [color, tags]
    with open(os.path.join(POB, 'Modules', 'BuildDisplayStats.lua'), encoding='utf-8') as f:
        text = f.read()
    text = text[:text.index('local minionDisplayStats')]
    stats = []
    for m in re.finditer(r'\{ stat = "(\w+)", label = "([^"]+)", fmt = "([^"]+)"', text):
        if m.group(1) not in [s[0] for s in stats]:
            stats.append([m.group(1), m.group(2), m.group(3)])
    with open(os.path.join(OUT, 'gamedata.json'), 'w', encoding='utf-8') as f:
        json.dump({'gems': gems, 'displayStats': stats}, f, ensure_ascii=False, separators=(',', ':'))
    print('gems', len(gems), 'displayStats', len(stats))


if __name__ == '__main__':
    main()
