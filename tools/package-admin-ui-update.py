"""Package a verified, frontend-only update without restarting Java or the KU52 worker."""
import argparse
import datetime as dt
import hashlib
import io
import json
from pathlib import Path
import re
import subprocess
import sys
import tarfile

ROOT = Path(__file__).resolve().parents[1]
REPORTS = {
    'consumption-scroll': 'backups/consumption-scroll/result.json',
    'consumption-actions': 'backups/consumption/result.json',
    'ku52-source': 'backups/ku52-source/result.json',
    'member-wallets': 'backups/member-wallets/result.json',
    'responsive': 'backups/admin-responsive/results.json',
    'notification-scroll': 'backups/notification-scroll/result.json',
    'service-auto-replies': 'backups/service-auto-replies/result.json',
    'wechat-menu': 'backups/wechat-menu/result.json',
    'asset-images': 'backups/asset-images/result.json',
    'list-editors': 'backups/list-editors/result.json',
    'member-matching': 'backups/member-matching/result.json',
    'member-query-speed': 'backups/member-query-speed/result.json',
}


def digest(data):
    return hashlib.sha256(data).hexdigest()


def json_bytes(value):
    return (json.dumps(value, ensure_ascii=False, indent=2) + '\n').encode('utf-8')


def publisher(release, archive_sha):
    # This publisher already verifies the current site, backs it up, publishes
    # hashed assets before the entry point, and rolls back on HTTP verification failure.
    template = (ROOT / 'tools/publish-admin-20261109-141610.py').read_text(encoding='utf-8')
    template = template.replace('20261109-141610', release)
    result, count = re.subn(r"ARCHIVE_SHA256 = '[a-f0-9]{64}'", f"ARCHIVE_SHA256 = '{archive_sha}'", template)
    assert count == 1
    return result.encode('utf-8')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--release-id', default=dt.datetime.now(dt.timezone(dt.timedelta(hours=8))).strftime('%Y%m%d-%H%M%S'))
    parser.add_argument('--release-notes', type=Path, help='UTF-8 notes and acceptance steps appended to the deployment guide')
    args = parser.parse_args()
    release = args.release_id
    assert re.fullmatch(r'\d{8}-\d{6}', release), 'Use YYYYMMDD-HHMMSS'
    title = 'yuhetang-admin-ui-' + release
    folder = ROOT / 'releases' / title
    target = folder.with_suffix('.tar.gz')
    assert not folder.exists() and not target.exists(), 'Release IDs are immutable'
    built = ROOT / 'dist/index.html'
    assert built.is_file(), 'Build first'
    assert built.stat().st_mtime >= max(p.stat().st_mtime for p in (ROOT / 'src').rglob('*') if p.is_file()), 'Rebuild after changing sources'
    index_sha = digest(built.read_bytes())
    checked, payload = {}, {}
    for name, relative in REPORTS.items():
        path = ROOT / relative
        report = json.loads(path.read_bytes())
        assert report.get('status', 'passed') == 'passed' and report.get('errors') == [] and report.get('unknown') == [], f'Tests failed: {name}'
        assert not report.get('failure'), f'Tests failed: {name}'
        assert path.stat().st_mtime >= built.stat().st_mtime, f'Rerun tests on the latest build: {name}'
        assert report.get('builtIndexSha256', index_sha) == index_sha, f'Tests used a different build: {name}'
        assert report.get('liveApisUsed', False) is False, f'Expected isolated UI tests: {name}'
        checked[name] = {'sha256': digest(path.read_bytes()), 'checks': report.get('checks', report.get('screens', report.get('results')))}
        payload[f'validation/{name}.json'] = path.read_bytes()
    subprocess.run([sys.executable, '-B', str(ROOT / 'tools/package-release.py'), '--release-id', release], cwd=ROOT, check=True)
    archive = ROOT / 'releases' / f'yuhetang-admin-{release}.zip'
    archive_sha = digest(archive.read_bytes())
    payload[archive.name] = archive.read_bytes()
    payload['publish.py'] = publisher(release, archive_sha)
    payload['validation.json'] = json_bytes({
        'release': release, 'builtIndexSha256': index_sha, 'frontendZipSha256': archive_sha,
        'scope': 'Admin frontend only; existing Java, database, uploads and KU52 synchronization unchanged',
        'liveDeploymentVerified': False, 'checks': checked,
    })
    notes = args.release_notes.read_text(encoding='utf-8') if args.release_notes else ''
    payload['README.md'] = f'''# 管理后台前端更新 {release}

只更新管理后台静态页面，包含当前累计前端功能；不更新 Java、不改数据库、不改酷鼠同步任务，不需要重新上传微信小程序。
保留既有客户、余额、消费、预约和图片上传文件。发布前备份受影响的旧静态文件；先发布资源，最后原子切换 index.html。HTTPS 检查失败自动恢复旧文件；备份会保留。

1. 把 `{title}.tar.gz` 和同名 `.sha256` 两个文件上传到 `/home/ubuntu/`。
2. 逐行执行（任一步失败就停止，不继续）：

```bash
cd /home/ubuntu &&
sha256sum --check {title}.tar.gz.sha256 &&
tar -xzf {title}.tar.gz &&
cd /home/ubuntu/{title} &&
sha256sum --check SHA256SUMS &&
sudo python3 -B ./publish.py
```

预期最后显示 `SUCCESS: ADMIN RELEASE {release}`，并打印备份路径。
打开 https://mp-admin.hetuonian.cn/admin，按 Ctrl+F5 后按下方验收步骤核对。
此包不包含 Java 或数据库迁移，不能替代前一份服务器累计更新包。需要已有兼容的后端接口。

默认现有站点目录 `/opt/1panel/www/sites/mp-admin/index`。脚本会先核对该目录当前首页与本机 HTTPS 一致；不一致时停止，不会修改站点或反向代理。
验证数据均为本地模拟数据，发布包不包含客户资料、微信密钥或酷鼠浏览器会话。
本地验证不代表已经在线上部署；以服务器 SUCCESS 输出和浏览器实际验收为准。

{notes}
'''.encode('utf-8')
    payload['SHA256SUMS'] = ''.join(f'{digest(data)}  {name}\n' for name, data in sorted(payload.items())).encode('ascii')
    folder.mkdir(parents=True)
    for name, data in payload.items():
        path = folder / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(data)
    with tarfile.open(target, 'w:gz', compresslevel=6) as tar:
        for name, data in sorted(payload.items()):
            member = tarfile.TarInfo(title + '/' + name)
            member.size = len(data)
            member.mode = 0o644
            tar.addfile(member, io.BytesIO(data))
    with tarfile.open(target, 'r:gz') as tar:
        assert set(tar.getnames()) == {title + '/' + name for name in payload}
        for name, data in payload.items():
            assert tar.extractfile(title + '/' + name).read() == data
    checksum = digest(target.read_bytes())
    target.with_name(target.name + '.sha256').write_text(f'{checksum}  {target.name}\n', encoding='ascii')
    target.with_name(target.name.removesuffix('.tar.gz') + '.README.md').write_bytes(payload['README.md'])
    print(json.dumps({'file': str(target), 'sha256': checksum, 'bytes': target.stat().st_size, 'builtIndexSha256': index_sha}, indent=2))


if __name__ == '__main__':
    main()
