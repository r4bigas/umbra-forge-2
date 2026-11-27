# -*- coding: utf-8 -*-
"""Convert Path of Building's TreeData (tree.lua + sprites.lua) into a compact
JSON bundle for the Umbra Forge web planner, and copy the sprite sheets.

Usage: python tools/build_tree_data.py [version]   (default 3_29)
       python tools/build_tree_data.py 3_30 --ggg path/to/data.json
The --ggg form takes GGG's official export (github.com/grindinggear/skilltree-export) for a tree PoB
does not ship yet: it writes PoB-format tree.lua/sprites.lua into app/engine/treedata/<version>/ (the
headless engine serves them as TreeData/<version>/) and downloads the sprite sheets from that repo.
       python tools/build_tree_data.py 3_30 --atlas path/to/data.json
The --atlas form converts GGG's Atlas tree export (github.com/grindinggear/atlastree-export) into
assets/atlas/atlas.json + sprite sheets for the web-only Atlas planner (PoB has no Atlas tree).
"""
import json
import os
import re
import shutil
import sys

POB = os.path.join(os.environ.get("APPDATA", ""), "Path of Building Community", "TreeData")
VERSION = sys.argv[1] if len(sys.argv) > 1 and not sys.argv[1].startswith('-') else "3_29"
ATLAS = sys.argv[sys.argv.index('--atlas') + 1] if '--atlas' in sys.argv else None
GGG = ATLAS or (sys.argv[sys.argv.index('--ggg') + 1] if '--ggg' in sys.argv else None)
GGG_ASSETS = "https://raw.githubusercontent.com/grindinggear/%s/master/assets/" % ('atlastree-export' if ATLAS else 'skilltree-export')
SRC = os.path.join(POB, VERSION)
OUT = os.path.join(os.path.dirname(__file__), "..", "assets", "atlas" if ATLAS else "tree")
ENGINE_TREE = os.path.join(os.path.dirname(__file__), "..", "app", "engine", "treedata", VERSION)


def to_lua(v, ind=0):
    """Lua table literal in PoB's TreeData style: object keys made of digits become numeric keys."""
    pad = '    ' * (ind + 1)
    if isinstance(v, dict):
        if not v:
            return '{}'
        items = []
        for k, x in v.items():
            key = '[%s]' % k if re.fullmatch(r'-?\d+', k) else '[%s]' % json.dumps(k, ensure_ascii=False)
            items.append('%s%s= %s' % (pad, key, to_lua(x, ind + 1)))
        return '{\n' + ',\n'.join(items) + '\n' + '    ' * ind + '}'
    if isinstance(v, list):
        if not v:
            return '{}'
        return '{\n' + ',\n'.join(pad + to_lua(x, ind + 1) for x in v) + '\n' + '    ' * ind + '}'
    if isinstance(v, bool):
        return 'true' if v else 'false'
    if v is None:
        return 'nil'
    if isinstance(v, str):
        return json.dumps(v, ensure_ascii=False)
    return repr(v)


def from_ggg(path):
    """Split GGG's export the way PoB ships it: tree.lua without sprite data, sprites.lua at zoom 0.3835."""
    with open(path, encoding='utf-8') as f:
        data = json.load(f)
    sprites = {'extraImages': data.pop('extraImages', {}),
               'sprites': {k: z.get('0.3835') or z['1'] for k, z in data.pop('sprites').items()}}
    data.pop('imageZoomLevels', None)
    # 3.30 added rich-text links to stat lines ("[SummonSpectralTiger::20|Summon Spectral Tiger]", "[Onslaught]");
    # PoB's mod parser and tooltips expect plain text, so keep only the displayed part
    link = re.compile(r'\[(?:[^\]|]*\|)?([^\]|]+)\]')
    for node in data['nodes'].values():
        for key in ('stats', 'reminderText', 'flavourText'):
            if isinstance(node.get(key), list):
                node[key] = [link.sub(r'\1', s) for s in node[key]]
        for eff in node.get('masteryEffects', []) + node.get('variantEffects', []):
            eff['stats'] = [link.sub(r'\1', s) for s in eff.get('stats', [])]
    for name, obj in () if ATLAS else (('tree.lua', data), ('sprites.lua', sprites)):
        os.makedirs(ENGINE_TREE, exist_ok=True)
        with open(os.path.join(ENGINE_TREE, name), 'w', encoding='utf-8', newline='\n') as f:
            f.write('return ' + to_lua(obj) + '\n')
    # the Lua round trip is what the engine reads, so the web bundle is built from the same tables
    return json.loads(json.dumps(data)), sprites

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
        # Lua escapes, not JSON's: \' and decimal \ddd also appear in PoB's tree.lua (2.68+)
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


def load(name):
    with open(os.path.join(SRC, name), encoding='utf-8') as f:
        return parse_lua(f.read())


def main():
    if GGG:
        tree, sprites = from_ggg(GGG)
    else:
        tree = load('tree.lua')
        sprites = load('sprites.lua')
    os.makedirs(OUT, exist_ok=True)

    keep = ('skill', 'name', 'icon', 'stats', 'reminderText', 'group', 'orbit', 'orbitIndex', 'out', 'in',
            'isNotable', 'isKeystone', 'isMastery', 'isJewelSocket', 'ascendancyName', 'isAscendancyStart',
            'classStartIndex', 'isBloodline', 'isMultipleChoice', 'isMultipleChoiceOption', 'flavourText',
            'grantedStrength', 'grantedDexterity', 'grantedIntelligence', 'grantedPassivePoints',
            'masteryEffects', 'inactiveIcon', 'activeIcon', 'expansionJewel', 'isProxy', 'isBlighted',
            'isWormhole', 'isMultipleChoiceVariant', 'variantEffects', 'connections')
    nodes = {}
    for nid, node in tree['nodes'].items():
        if nid == 'root':
            continue
        nodes[nid] = {k: node[k] for k in keep if k in node and node[k] not in ([], {}, None)}
    for nid in tree['nodes'].get('root', {}).get('out', []) if ATLAS else []:
        nodes[nid]['isAtlasStart'] = True  # the Atlas has one start node, linked from "root"

    groups = {k: {'x': round(g['x'], 2), 'y': round(g['y'], 2), 'orbits': g.get('orbits', []),
                  'bg': g.get('background'), 'proxy': g.get('isProxy', False), 'nodes': g.get('nodes', [])}
              for k, g in tree['groups'].items()}

    sheets = {}
    sprite_out = {}
    for kind, data in sprites['sprites'].items():
        fname = re.sub(r'\?.*$', '', data['filename']).rsplit('/', 1)[-1]
        sheets[fname] = True
        sprite_out[kind] = {'file': fname, 'w': data['w'], 'h': data['h'],
                            'coords': {k: [c['x'], c['y'], c['w'], c['h']] for k, c in data['coords'].items()}}

    bundle = {
        'version': VERSION.replace('_', '.'),
        'classes': tree.get('classes', []),
        'alternateAscendancies': tree.get('alternate_ascendancies', []),
        'groups': groups,
        'nodes': nodes,
        'bounds': [tree['min_x'], tree['min_y'], tree['max_x'], tree['max_y']],
        'constants': tree['constants'],
        'points': tree['points'],
        'jewelSlots': tree.get('jewelSlots', []),
        'sprites': sprite_out,
        'extraImages': sprites.get('extraImages', {}),
    }
    with open(os.path.join(OUT, 'atlas.json' if ATLAS else 'tree.json'), 'w', encoding='utf-8') as f:
        json.dump(bundle, f, ensure_ascii=False, separators=(',', ':'))

    for fname in sheets:
        src = os.path.join(SRC, fname)
        if GGG:
            from urllib.request import urlretrieve
            urlretrieve(GGG_ASSETS + fname, os.path.join(OUT, fname))
        elif os.path.exists(src):
            shutil.copy2(src, os.path.join(OUT, fname))
        else:
            print('missing sheet', fname)
    print('nodes', len(nodes), 'groups', len(groups), 'sheets', len(sheets))
    if not ATLAS:
        build_gems_and_stats()


def build_gems_and_stats():
    """Gem colours (by attribute requirement) and PoB's sidebar stat labels."""
    root = os.path.dirname(POB)
    with open(os.path.join(root, 'Data', 'Gems.lua'), encoding='utf-8') as f:
        text = f.read()
    gems = {}
    for m in re.finditer(r'name = "([^"]+)",.*?tagString = "([^"]*)",\s*reqStr = (\d+),\s*reqDex = (\d+),\s*reqInt = (\d+)', text, re.S):
        name, tags, s, d, i = m.group(1), m.group(2), int(m.group(3)), int(m.group(4)), int(m.group(5))
        top = max(s, d, i)
        color = 'w' if top == 0 else ('r' if s == top else 'g' if d == top else 'b')
        gems[name] = [color, tags]
    with open(os.path.join(root, 'Modules', 'BuildDisplayStats.lua'), encoding='utf-8') as f:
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
