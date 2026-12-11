"""Package a tested admin build; leave Java, business data and live deployment alone."""
import argparse
import datetime as dt
import hashlib
import io
import json
from pathlib import Path
import re
import stat
import tarfile
import zipfile

ROOT = Path(__file__).resolve().parents[1]


def sha(data):
    return hashlib.sha256(data).hexdigest()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--dist', type=Path, required=True)
    parser.add_argument('--motion-report', type=Path, required=True)
    parser.add_argument('--actions-report', type=Path, required=True)
    parser.add_argument('--cache-report', type=Path)
    parser.add_argument('--source-report', type=Path,
                        help='Member-source progress regression report for this exact build')
    parser.add_argument('--base-index', type=Path,
                        help='Verified live baseline index; stop publishing if another update replaced it')
    parser.add_argument('--verification', action='append', default=[], metavar='NAME=PATH',
                        help='Additional local regression report, bound to the same build')
    parser.add_argument('--release-id', default=dt.datetime.now(dt.timezone(dt.timedelta(hours=8))).strftime('%Y%m%d-%H%M%S'))
    args = parser.parse_args()
    assert re.fullmatch(r'\d{8}-\d{6}', args.release_id)
    index = (args.dist / 'index.html').read_bytes()
    reports = {}
    checks = [('motion', args.motion_report), ('actions', args.actions_report)]
    if args.cache_report:
        checks.append(('cache', args.cache_report))
    if args.source_report:
        assert args.cache_report, 'Member-source updates must include the cache update regression'
        checks.append(('member-source-progress', args.source_report))
    for item in args.verification:
        name, path = item.split('=', 1)
        assert re.fullmatch(r'[a-z0-9-]+', name) and name not in {key for key, _ in checks}, name
        checks.append((name, Path(path)))
    for name, path in checks:
        report = json.loads(path.read_bytes())
        assert report['status'] == 'passed' and report['errors'] == [] and report['unknown'] == [], name
        assert report['builtIndexSha256'] == sha(index), f'{name}: tested a different build'
        assert report['liveApisUsed'] is False, f'{name}: tests must not use customer data'
        reports[f'validation/{name}.json'] = path.read_bytes()
    files = {}
    for path in sorted(args.dist.rglob('*')):
        if not path.is_file():
            continue
        name = path.relative_to(args.dist).as_posix()
        assert not path.is_symlink() and (name in {'index.html', 'favicon.svg', 'admin-version.json'} or name.startswith(('assets/', 'media/'))), name
        assert not name.endswith(('.map', '.env', '.key', '.pem')), name
        files[name] = path.read_bytes()
    for reference in re.findall(rb'(?:src|href)="(/assets/[^"?]+)', index):
        assert reference.decode().lstrip('/') in files
    if args.cache_report:
        manifest = json.loads(files['admin-version.json'])
        assert f'content="{manifest["version"]}"'.encode() in index
    files['SHA256SUMS'] = ''.join(f'{sha(data)}  {name}\n' for name, data in files.items()).encode('ascii')
    zipped = io.BytesIO()
    with zipfile.ZipFile(zipped, 'w', compression=zipfile.ZIP_DEFLATED, compresslevel=6) as archive:
        for name, data in files.items():
            info = zipfile.ZipInfo(name, date_time=dt.datetime.now().timetuple()[:6])
            info.create_system = 3
            info.external_attr = (stat.S_IFREG | 0o644) << 16
            archive.writestr(info, data, compress_type=zipfile.ZIP_DEFLATED, compresslevel=6)
    release = args.release_id
    publisher = (ROOT / 'tools/publish-admin-20261109-141610.py').read_text(encoding='utf-8')
    publisher = publisher.replace('20261109-141610', release)
    publisher, count = re.subn(r"ARCHIVE_SHA256 = '[a-f0-9]{64}'", f"ARCHIVE_SHA256 = '{sha(zipped.getvalue())}'", publisher)
    assert count == 1 and "DOMAIN = 'mp-admin.hetuonian.cn'" in publisher
    base_hash = sha(args.base_index.read_bytes()) if args.base_index else None
    if base_hash:
        publisher, count = re.subn(r'^EXPECTED_BASE_INDEX_SHA256 = None$',
                                  f"EXPECTED_BASE_INDEX_SHA256 = '{base_hash}'", publisher, flags=re.MULTILINE)
        assert count == 1, 'Missing deployment baseline guard'
    # The customer uses /; validate it as well as the historical /admin route.
    publisher = publisher.replace("path = '/admin' if name == 'index.html' else '/' + name", "path = '/' if name == 'index.html' else '/' + name")
    compile(publisher, 'publish.py', 'exec')
    feature = 'member-query' if args.source_report else 'cache' if args.cache_report else 'interaction'
    title = f'yuhetang-admin-{feature}-{release}'
    description = '会员查询状态与进度更新' if args.source_report else '交互与缓存更新' if args.cache_report else '交互修复'
    readme = f'''# 管理后台{description} {release}

只更新 https://mp-admin.hetuonian.cn/ 的前端静态文件。
不更新 Java、不改数据库、不重启酷鼠同步服务，不需要上传微信小程序。
保留客户、会员余额、消费、预约、微信配置和上传图片。

## 执行
把 `{title}.tar.gz` 与同名 `.sha256` 上传至 `/home/ubuntu`，逐行执行：

```bash
cd /home/ubuntu &&
sha256sum --check {title}.tar.gz.sha256 &&
tar -xzf {title}.tar.gz &&
cd /home/ubuntu/{title} &&
sha256sum --check SHA256SUMS &&
sudo python3 -B ./publish.py
```

成功标志：`SUCCESS: ADMIN RELEASE {release}`。
脚本先确认现有站点、备份，再先发布哈希资源、原子更新首页、最后更新版本标识；HTTPS 校验失败会恢复旧文件。
保留已有旧哈希资源，避免已打开页面因资源被删除而异常。
默认已有站点目录 `/opt/1panel/www/sites/mp-admin/index`。不符合时停止，不自动改 Nginx 或站点配置。

## 修复及验收
1. Ant Design 控件在组件层关闭过渡，不再依赖系统是否允许动画，避免下拉/遮罩生命周期卡住。
2. 手机端漫游引导居中显示，防止提示面板在屏幕外或被遮罩挡住。
3. 保留打包时工作区已有的兼容性修正与服务号回复功能；本包不涉及业务数据。
4. 发布后在原故障电脑刷新：选择会员/来源筛选，再点刷新；打开档案和余额、关闭后继续点击。
5. 手机端打开“操作引导”，验证下一步/跳过可用。可分别在开启和关闭系统减少动画时验证。

## 验证边界
本包验证使用本地模拟接口，没有登录生产客户账号，没有读写生产业务数据。
validation/motion.json 为浏览器/权限/动画/触控组合测试；validation/actions.json 为多端按钮回归。
本地测试通过不等于客户电脑已经验证。发布前线上仍是旧版本，最终以原故障电脑复测为准。
'''.encode('utf-8')
    if args.source_report:
        readme += '''
## 会员查询状态与进度
- 打开新客户的余额或消费记录后自动读取后台状态；待查询任务每 2 秒检查一次，不需要反复点击同步。
- 分别显示排队、同步、成功、未匹配、登录失效、失败。排队/同步显示本页等待时间；超过 30 秒或 2 分钟给出明确提示。
- 显示最近状态检查时间、上次开始查询和源数据更新时间。没有真实队列位置或百分比，不虚构进度。
- 登录失效显示“查询已中止”，不再同时显示“等待资料核对”；重试排队与上一轮登录失效分开说明。
- 活动任务的按钮只检查进度，不重复提交；提交中防重复点击。失败保留已同步余额及消费记录，不把未知金额显示为 0。
- 消费记录仍仅表格内部滚动，标题、筛选与分页留在当前屏幕。

## 必须明确的边界
这是前端状态反馈更新，不会自动恢复服务器保存的酷鼠登录、不调整队列/每日同步计划、不承诺源系统固定响应时间。
如果仍显示登录失效，需要管理员更新 Ubuntu 同步服务保存的登录会话后重试。只在自己电脑登录酷鼠，不会自动更新服务器会话。
本包不要求客户重新微信授权、不修改会员绑定、不充值扣款，也不会更新微信小程序。
当前查询失败没有新数据时，不得将其解释为非会员、余额为零或没有消费。

## 发布后的验收
1. 刷新管理后台，打开一个此前未查询的客户：应立即显示明确状态而非混合的等待/失败提示。
2. 后台任务排队/运行时，观察等待秒数和检查时间；不需重复按同步。
3. 登录失效时应明确显示查询中止。已有成功数据的客户仍可看原数据及更新时间。
4. 打开消费记录，确认手机与桌面上只有表格内容滚动，标题、筛选、分页不离屏。
5. validation 目录包含这一次构建的查询进度、查询轮询、来源只读、本地余额回归、表格滚动以及原有交互/缓存测试报告。
这些测试全部使用合成数据和本地拦截接口，不代表生产酷鼠授权已经恢复。需要在用户服务器发布后验证真实查询链路。
'''.encode('utf-8')
    if args.cache_report:
        readme += '''
## 缓存与新版提示
- 每次构建自动生成版本号；入口 HTML、JS、admin-version.json 使用同一版本。
- 页面打开时、可见状态下每 60 秒、返回窗口/页面以及网络恢复后检测版本；请求不使用缓存且不携带登录凭证。
- 检测到新版本仅显示提示，用户确认已保存后才刷新；不清理登录信息、客户资料或已保存内容。
- HTML 回退、离线、超时、错误 JSON 不触发刷新；资源加载异常可手动刷新，不会无限自动重载。
- 首次安装此机制：已经打开的旧网页须普通刷新一次。未运行新版代码的旧网页无法收到新机制的提示。
- 仍需维持站点首页 Cache-Control: no-cache（当前线上已核对）。不要将入口 HTML 配为长期 immutable 缓存。
- 本地 validation/cache.json 覆盖新版检测、缓存请求参数、未保存输入、确认取消、登录保留、回滚、手机布局。
'''.encode('utf-8')
    if base_hash:
        readme += f'''
## 合并基线与防覆盖检查
本包基于已核实的线上服务项目详情版本合并，仅替换会员查询相关组件；保留该版详情面板、导入、列表编辑、缓存及交互修正。
基线首页 SHA256：`{base_hash}`。
部署前若当前首页已被其他更新替换，脚本会在改动前 STOP，避免覆盖另一包。不要跳过或删除此检查，应重新合并当前线上版本。
同一包允许重复安装。不需要先发布旧的会员查询包或旧的服务详情包；它们可能互相覆盖。
'''.encode('utf-8')
    payload = {
        f'yuhetang-admin-{release}.zip': zipped.getvalue(),
        'publish.py': publisher.encode('utf-8'),
        'README.md': readme,
        'validation.json': (json.dumps({'release': release, 'builtIndexSha256': sha(index),
            'scope': 'admin frontend only', 'liveDeploymentVerified': False,
            'sourceRoot': str(args.dist.resolve().parent), 'files': len(files),
            'reports': [name for name, _ in checks], 'baseIndexSha256': base_hash}, ensure_ascii=False, indent=2)+'\n').encode(),
        **reports,
    }
    payload['SHA256SUMS'] = ''.join(f'{sha(data)}  {name}\n' for name, data in sorted(payload.items())).encode('ascii')
    out = ROOT / 'releases' / f'{title}.tar.gz'
    out.parent.mkdir(exist_ok=True)
    assert not out.exists() and not out.with_name(out.name+'.sha256').exists(), 'Immutable release ID already exists'
    with tarfile.open(out, 'w:gz') as archive:
        for name, data in sorted(payload.items()):
            entry = tarfile.TarInfo(f'{title}/{name}')
            entry.size = len(data)
            entry.mode = 0o644
            archive.addfile(entry, io.BytesIO(data))
    with tarfile.open(out, 'r:gz') as archive:
        for name, data in payload.items():
            assert archive.extractfile(f'{title}/{name}').read() == data
    out.with_name(out.name+'.sha256').write_text(f'{sha(out.read_bytes())}  {out.name}\n', encoding='ascii')
    out.with_name(f'{title}.README.md').write_bytes(readme)
    print(json.dumps({'file': str(out), 'bytes': out.stat().st_size, 'sha256': sha(out.read_bytes()),
        'release': release, 'builtIndexSha256': sha(index), 'deployed': False}, indent=2))


if __name__ == '__main__':
    main()
