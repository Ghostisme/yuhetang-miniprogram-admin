"""Package verified native store-item imports with the current admin and Java."""
import argparse
import datetime as dt
import importlib.util
import io
import json
from pathlib import Path
import re
import subprocess
import sys
import tarfile
import xml.etree.ElementTree as ET
import zipfile

ROOT = Path(__file__).resolve().parents[1]
SPEC = importlib.util.spec_from_file_location('store_import_release_helpers', ROOT / 'tools/package-notification-rbac.py')
HELPERS = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(HELPERS)
PACKAGE, require = HELPERS.PACKAGE, HELPERS.require
sha, json_bytes, source_snapshot = HELPERS.sha, HELPERS.json_bytes, HELPERS.source_snapshot


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--release-id', required=True)
    parser.add_argument('--workbook', type=Path, required=True, help='Prepared two-product workbook; included for manual import only')
    args = parser.parse_args()
    release = args.release_id
    require(re.fullmatch(r'\d{8}-\d{6}', release), 'Invalid release ID')
    require(args.workbook.is_file() and args.workbook.suffix.lower() == '.xlsx', 'Prepared workbook is missing')
    backend = ROOT.parent / 'yuhetang-miniprogram-backend'
    title = f'yuhetang-server-update-{release}'
    folder, target = ROOT / 'releases' / title, ROOT / 'releases' / (title + '.tar.gz')
    require(not folder.exists() and not target.exists(), 'Release IDs are immutable')
    build, jar = ROOT / 'dist/index.html', backend / 'target-api/reservation-api-1.0.0.jar'
    for repo, entry in ((ROOT, build), (backend, jar)):
        require(entry.is_file(), 'Build component first: ' + str(entry))
        latest = max(p.stat().st_mtime for p in (repo / 'src').rglob('*') if p.is_file())
        require(entry.stat().st_mtime >= latest, 'Build predates sources: ' + str(entry))
    build_sha, jar_sha = sha(build.read_bytes()), sha(jar.read_bytes())
    payload, checked = {}, {}
    for name, relative in {
        'store-imports': 'backups/store-imports/result.json',
        'admin-guides': 'backups/admin-guides/result.json',
    }.items():
        path = ROOT / relative
        report = json.loads(path.read_bytes())
        require(report.get('status') == 'passed' and not report.get('failure')
                and report.get('errors') == [] and report.get('unknown') == []
                and report.get('liveApisUsed') is False, 'Browser verification failed: ' + name)
        require(report.get('builtIndexSha256') == build_sha and path.stat().st_mtime >= build.stat().st_mtime,
                'Rerun browser verification against the current build: ' + name)
        payload[f'validation/{name}.json'] = path.read_bytes()
        checked[name] = report
    for name, minimum in (('StoreServiceImportsIntegrationTest', 10), ('ImportGuidesIntegrationTest', 3)):
        suite_path = backend / f'target-api/surefire-reports/TEST-com.yuwatang.reservation.{name}.xml'
        suite = ET.parse(suite_path).getroot()
        require(int(suite.attrib['tests']) >= minimum
                and all(int(suite.attrib.get(k, 0)) == 0 for k in ('failures', 'errors', 'skipped')),
                'Required API integration tests failed: ' + name)
        require(suite_path.stat().st_mtime >= max(p.stat().st_mtime for p in (backend / 'src').rglob('*') if p.is_file()),
                'API verification predates sources: ' + name)
        payload[f'validation/{name}.xml'] = suite_path.read_bytes()
    java = PACKAGE.read_tar(backend / 'releases' / f'yuhetang-java-docker-{release}.tar.gz', f'yuhetang-java-docker-{release}/')
    java_report = json.loads(java['validation.json'])
    tests = java_report['backendTests']
    require(tests['tests'] >= 297 and not any(tests[k] for k in ('failures', 'errors', 'skipped')), 'Full backend tests required')
    require(java['reservation.jar'] == jar.read_bytes() and java_report['backendJarSha256'] == jar_sha
            and java_report['migrationFiles'] == 19, 'Java artifact mismatch')
    with zipfile.ZipFile(jar) as archive:
        for name in ('StoreServiceImports', 'StoreServiceImportsApi', 'ServiceAdministrationApi'):
            require(f'BOOT-INF/classes/com/yuwatang/reservation/{name}.class' in archive.namelist(), 'API missing from artifact: ' + name)
    subprocess.run([sys.executable, '-B', '-X', 'utf8', str(ROOT / 'tools/package-release.py'), '--release-id', release], cwd=ROOT, check=True)
    admin = PACKAGE.read_zip(ROOT / 'releases' / f'yuhetang-admin-{release}.zip')
    for name, data in admin.items():
        if name != 'SHA256SUMS':
            require(data == (ROOT / 'dist' / name).read_bytes(), 'Admin artifact differs from build: ' + name)
    for prefix, files in (('server/java/', java), ('server/admin/', admin)):
        payload.update({prefix + name: data for name, data in files.items()})
    for name in ('update.py', 'update.sh'):
        payload[name] = (ROOT / 'deploy/unified' / name).read_bytes().replace(b'\r\n', b'\n')
    payload['validation/java-component.json'] = java['validation.json']
    payload['validation/source-files.json'] = json_bytes({'admin': source_snapshot(ROOT), 'java': source_snapshot(backend)})
    updater = subprocess.run([sys.executable, '-B', '-X', 'utf8', str(ROOT / 'tools/test_unified_update.py')],
                             cwd=ROOT, capture_output=True, encoding='utf-8')
    require(updater.returncode == 0, updater.stdout + updater.stderr)
    payload['validation/updater-tests.txt'] = (updater.stdout + updater.stderr).encode('utf-8')
    for width in ('desktop', '768', '390', '320'):
        payload[f'preview/headquarters-{width}.png'] = (ROOT / f'backups/store-imports/headquarters-{width}.png').read_bytes()
    payload['preview/branch-phone.png'] = (ROOT / 'backups/store-imports/branch-phone.png').read_bytes()
    for name in ('门店品项资料导入.md', '总部与门店品项管理.md'):
        payload['docs/' + name] = (ROOT / 'docs' / name).read_bytes()
    workbook_name = '裕和堂-两款商品-门店品项导入-20261117.xlsx'
    payload['data/' + workbook_name] = args.workbook.read_bytes()
    payload['validation/summary.json'] = json_bytes({
        'releaseId': release, 'scope': 'admin-and-java', 'builtIndexSha256': build_sha, 'javaJarSha256': jar_sha,
        'backendTests': tests, 'browserChecks': {name: len(report['checks']) for name, report in checked.items()},
        'newStoreImportMigrationCount': 0, 'cumulativeMigrationCount': 19, 'automaticDataImport': False,
        'liveDeploymentPerformed': False, 'dockerRuntimeTested': False, 'realWechatDeliveryTested': False,
        'miniprogramChangedByThisUpdate': False, 'manualImportWorkbookSha256': sha(args.workbook.read_bytes()),
    })
    payload['README.md'] = f'''# 门店品项资料直接导入 {release}

本包包含当前累计管理后台和 Java，新增“资料导入 → 门店品项资料”。不需要再运行商品同步脚本。总部可选一家、多家或全部门店；门店账号只能导入本店。

## 部署

上传外层 {title}.tar.gz 和同名 .sha256 到 /home/ubuntu，然后执行：

```bash
cd /home/ubuntu
sha256sum --check {title}.tar.gz.sha256 &&
tar -xzf {title}.tar.gz &&
sudo bash /home/ubuntu/{title}/update.sh --check &&
sudo bash /home/ubuntu/{title}/update.sh
```

成功标记为 SUCCESS: SERVER RELEASE {release}，Java Health=healthy。更新后打开 https://mp-admin.hetuonian.cn/admin 并 Ctrl+F5 刷新；手机关闭旧页面再重新进入。无需为本次后台导入重新发版小程序。

## 两款商品导入九家门店

1. 将 data/{workbook_name} 下载到本地；也可继续使用之前已填好的八列表格，内容一致。
2. 总部账号进入“资料导入”，选择“门店品项资料”。不要选“总部品牌养护品项资料”，后者仍只写品牌草稿。
3. 选择“同一份资料导入选定门店”，点击“选择全部 9 家门店”（实际以页面门店数为准）。
4. 上传上述表格并点击“预检文件”。两行乘九店共处理18个品项，已存在且内容相同的会跳过；确认门店与新增、更新、跳过数量后点击“确认执行导入”。
5. 到“品牌与内容 → 全部门店品项”核对，或切换具体门店。保存后直接生效，无需再发布总部草稿；小程序重新进入页面读取最新资料。

表格包含三年陈蕲艾条、元气昼夜艾灸贴，沿用已提供的两条 /uploads/ 图片路径；图片仍从服务器现有上传目录读取，不自动上传替换。文件只提供人工导入，安装程序不会执行导入。

## 增量与权限

按“门店 + 品项ID”增量新增或更新，未列入文件的品项保留，不会自动下架其他项目。已有价格、英文标题、标签、养护步骤、扩展字段与历史预约保留；本模板内的空白展示字段会被清空，enabled 留空按 true。新商品沿用匹配的已发布品牌展示资料。

可选下载九列新模板并逐行填写 storeId，改用“按表格 storeId 列分别导入”。单次展开最多5000项。文件错误整批不保存，预检后资料或门店变化会要求重新预检。

使用现有 services:write“门店项目维护”权限；总部按数据范围管理各门店，门店账号仅限本店。通用 imports:write 不额外授予门店品项维护，品牌草稿导入继续保留。详细规则见 docs/门店品项资料导入.md。

## 保留现有数据

复用既有整体更新程序、Docker、独立 MySQL、网关、环境配置和上传目录。先校验、备份业务库及相关文件，再切换 Java 和发布后台。备份位置以脚本输出为准，一般在 /var/backups/yuhetang-unified/。旧容器保留。

门店品项导入自身新增迁移为0；累计 Java 包含 V1–V19，服务器只执行缺失的已有迁移。V19 为保留无手机号客户档案的兼容结构变更。已有业务数据保留，不重新初始化、不自动补导、不自动改变上下架状态。微信凭证及模板配置继续使用服务器现有值。

## 验证

- 管理后台 TypeScript/Vite 构建通过。
- Java 全量 {tests['tests']} 项测试通过，失败、错误、跳过均为0，包含本次10项门店导入测试：原八列批量导入九店、真实 Excel 解析、增量与价格保留、重复导入、权限越界、冲突与事务等。
- 当前构建通过门店导入 {len(checked['store-imports']['checks'])} 组浏览器检查，以及 Tour/导入示例 {len(checked['admin-guides']['checks'])} 项回归。验证包含1366/768/390/320宽度和总部、门店、只读角色。
- validation/ 含构建哈希、测试报告和源码快照；preview/ 为本地实际页面截图。浏览器使用隔离数据，Java 使用测试数据库。
- 本地未执行线上部署、目标 Docker 运行或真实微信发送。本次未自动提交推送源码。

Admin index SHA256: {build_sha}
Java JAR SHA256: {jar_sha}
'''.encode('utf-8')
    payload['manifest.json'] = json_bytes({
        'schemaVersion': 1, 'releaseId': release, 'scope': 'admin-and-java',
        'createdAt': dt.datetime.now(dt.timezone.utc).isoformat(),
        'javaJarSha256': jar_sha, 'builtIndexSha256': build_sha,
        'files': [{'path': name, 'bytes': len(data), 'sha256': sha(data)} for name, data in sorted(payload.items())],
    })
    payload['SHA256SUMS'] = ''.join(sha(data) + '  ' + name + '\n' for name, data in sorted(payload.items())).encode('utf-8')
    for name, data in payload.items():
        path = folder / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(data)
    PACKAGE.UPDATE.verify_package(folder)
    with tarfile.open(target, 'x:gz', compresslevel=6) as archive:
        for name, data in sorted(payload.items()):
            entry = tarfile.TarInfo(title + '/' + name)
            entry.size, entry.mode = len(data), 0o755 if name.endswith('.sh') else 0o644
            entry.mtime = int(dt.datetime.now(dt.timezone.utc).timestamp())
            archive.addfile(entry, io.BytesIO(data))
    with tarfile.open(target, 'r:gz') as archive:
        require(len(archive.getmembers()) == len(payload), 'Archive file count mismatch')
        for entry in archive:
            require(entry.isfile() and entry.name.startswith(title + '/'), 'Invalid archive entry')
            name = entry.name[len(title) + 1:]
            require(name in payload and archive.extractfile(entry).read() == payload[name], 'Archive bytes mismatch')
    Path(str(target) + '.sha256').write_text(sha(target.read_bytes()) + '  ' + target.name + '\n', encoding='ascii')
    PACKAGE.check_outer(target)
    (ROOT / 'releases' / (title + '.README.md')).write_bytes(payload['README.md'])
    print(json.dumps({'status': 'verified', 'release': release, 'archive': str(target),
                      'bytes': target.stat().st_size, 'sha256': sha(target.read_bytes()), 'files': len(payload)}, ensure_ascii=False, indent=2))


if __name__ == '__main__':
    main()
