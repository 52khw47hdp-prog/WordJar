# 工具 · 把 Anki 牌组 .apkg 转成网站能直接读的 decks/xxx.js
# 用法：python 工具_转换牌组.py <apkg 路径> <1=单词 / 2=生活口语>
import json, os, re, shutil, sqlite3, sys, tempfile, zipfile

HERE = os.path.dirname(os.path.abspath(__file__))
OUTDIR = os.path.join(HERE, 'decks')


def open_col(apkg):
    z = zipfile.ZipFile(apkg)
    name = 'collection.anki21' if any(i.filename == 'collection.anki21' for i in z.infolist()) else 'collection.anki2'
    tmp = tempfile.mkdtemp()
    z.extract(name, tmp)
    return sqlite3.connect(os.path.join(tmp, name))


def strip_tags(s):
    s = re.sub(r'<br\s*/?>', ' ', s or '')
    s = re.sub(r'<[^>]+>', '', s)
    return re.sub(r'\s+', ' ', s).strip()


def build_words(src, dst):
    con = open_col(src)
    cards = []
    for nid, flds in con.execute('select id, flds from notes order by id'):
        f = (flds.split('\x1f') + [''] * 10)[:10]
        seq, word, blank, tip, ipa, snd, pic, ex, zh, lv = f
        m = re.search(r'wa_(\S+)\.webp', pic)
        m2 = re.search(r'wa_(\S+?)_us\.mp3', snd)
        cards.append({
            'id': nid, 'w': strip_tags(word), 'ipa': strip_tags(ipa),
            'blank': blank, 'tip': strip_tags(tip).replace('提示：', ''),
            'ex': strip_tags(ex), 'zh': strip_tags(zh), 'lv': lv.strip(),
            'img': m.group(1) if m else '', 'snd': m2.group(1) if m2 else '',
        })
    con.close()
    data = {'key': 'words', 'name': '单词', 'sub': '词罐 · %d 词，图片 + 美音 + 例句挖空' % len(cards), 'cards': cards}
    write(dst, data)
    print('单词卡 %d 张 -> %s' % (len(cards), dst))


def build_oral(src, dst, media_dir):
    con = open_col(src)
    cards = []
    for nid, flds in con.execute('select id, flds from notes order by id'):
        f = (flds.split('\x1f') + [''] * 10)[:10]
        zh, en, explain, words, colloc, scene, similar, reply, audio, source = f
        zh, en = strip_tags(zh), strip_tags(en)
        if not (zh and en):
            continue
        m = re.search(r'\[sound:(\S+?)\]', audio)
        cards.append({
            'id': nid, 'zh': zh, 'en': en,
            'explain': explain.strip(),
            'scene': strip_tags(scene),
            'similar': similar.strip(),
            'reply': re.sub(r'^对方(一般|通常|常)?(会|常)?(说|回|答)[:：，,]?\s*', '', reply.strip()),
            'words': words.strip(),
            'colloc': strip_tags(colloc),
            'audio': m.group(1) if m else '',
        })
    con.close()

    # 把音频从 apkg 里抽出来，网页才能播放
    z = zipfile.ZipFile(src)
    mmap = {}
    if 'media' in z.namelist():
        mmap = {v: k for k, v in json.loads(z.read('media').decode('utf-8')).items()}
    os.makedirs(media_dir, exist_ok=True)
    got = 0
    for c in cards:
        name = c['audio']
        if not name or name not in mmap:
            c['audio'] = ''
            continue
        out = os.path.join(media_dir, name)
        if (not os.path.exists(out)) or os.path.getsize(out) == 0:
            with z.open(mmap[name]) as fh, open(out, 'wb') as wh:
                shutil.copyfileobj(fh, wh)
        got += 1
    z.close()

    data = {'key': 'oral', 'name': '生活口语',
            'sub': '英语口语大全 · %d 句，中英对照 + 讲解 + 真人音频' % len(cards),
            'cards': cards}
    write(dst, data)
    print('口语卡 %d 张、音频 %d 条 -> %s' % (len(cards), got, dst))


def write(dst, data):
    os.makedirs(os.path.dirname(dst), exist_ok=True)
    with open(dst, 'w', encoding='utf-8') as fh:
        fh.write('window.WD_DECK=' + json.dumps(data, ensure_ascii=False, separators=(',', ':')) + ';')


def main():
    if len(sys.argv) < 3:
        print('用法：python 工具_转换牌组.py <apkg 路径> <1=单词 / 2=生活口语>')
        return
    apkg, kind = sys.argv[1].strip('"'), sys.argv[2].strip()
    key = 'words' if kind == '1' else 'oral'
    dst = os.path.join(OUTDIR, key + '.js')
    if key == 'words':
        build_words(apkg, dst)
    else:
        build_oral(apkg, dst, os.path.join(HERE, 'oral_audio'))
    print('完成：刷新网页即可使用（旧的同名牌组会被覆盖，学习记录保留）。')


if __name__ == '__main__':
    main()
