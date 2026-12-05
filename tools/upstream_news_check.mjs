// Check of the GGG forum reader in tools/upstream_check.mjs (kind "news"), on a trimmed copy of the forum's markup.
import assert from 'node:assert/strict';
import { parseForum, cmpVersion } from './upstream_check.mjs';

const row = (id, title, date) => `<tr><td class="thread"><div class="thread_title"><div class="title">
    <a href="/forum/view-thread/${id}">
        ${title}
    </a></div></div><div class="postBy"><span class="profile-link staff post_by_account"><a href="/account/view-profile/X">X</a></span><span class="post_date">, ${date}</span></div></td></tr>`;
const html = `<table>${row(4016665, '0.5.5h Patch Notes', 'Nov 17, 2026, 8:23:33 PM')}${row(4022317, 'Mac Client &amp; Co-op', 'Dec 5, 2026, 5:00:00 PM')}</table>`;
const list = parseForum(html);
assert.deepEqual(list.map((p) => [p.id, p.title, p.date]), [['4016665', '0.5.5h Patch Notes', '2026-11-17'], ['4022317', 'Mac Client & Co-op', '2026-12-05']]);
assert.equal(list[0].url, 'https://www.pathofexile.com/forum/view-thread/4016665');
assert.deepEqual(parseForum('<title>Attention Required! | Cloudflare</title>'), [], 'a blocked page lists nothing');
// "ported" of the news source is a date: it compares with the same function as versions
assert.ok(cmpVersion('2026-12-05', '2026-12-03') > 0 && cmpVersion('2026-11-30', '2026-12-01') < 0);
console.log('upstream news check ok');
