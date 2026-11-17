"""Package verified headquarters service management with the existing server updater."""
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
SPEC = importlib.util.spec_from_file_location('release_helpers', ROOT / 'tools/package-notification-rbac.py')
HELPERS = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(HELPERS)
PACKAGE, require = HELPERS.PACKAGE, HELPERS.require
sha, json_bytes, source_snapshot = HELPERS.sha, HELPERS.json_bytes, HELPERS.source_snapshot


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--release-id', required=True)
    release = parser.parse_args().release_id
    require(re.fullmatch(r'\d{8}-\d{6}', release), 'Invalid release ID')
    backend = ROOT.parent / 'yuhetang-miniprogram-backend'
    title = f'yuhetang-server-update-{release}'
    folder, target = ROOT / 'releases' / title, ROOT / 'releases' / (title + '.tar.gz')
    require(not folder.exists() and not target.exists(), 'Release IDs are immutable')
    build = ROOT / 'dist/index.html'
    jar = backend / 'target-api/reservation-api-1.0.0.jar'
    for repo, entry in ((ROOT, build), (backend, jar)):
        require(entry.is_file(), 'Build component first: ' + str(entry))
        sources = [p for p in (repo / 'src').rglob('*') if p.is_file()]
        require(entry.stat().st_mtime >= max(p.stat().st_mtime for p in sources), 'Build predates sources')
    build_sha, jar_sha = sha(build.read_bytes()), sha(jar.read_bytes())
    payload, checked = {}, {}
    for name, relative in {
        'service-overview': 'backups/service-overview/result.json',
        'list-editors': 'backups/list-editors/result.json',
        'admin-guides': 'backups/admin-guides/result.json',
    }.items():
        path = ROOT / relative
        report = json.loads(path.read_bytes())
        require(report.get('status') == 'passed' and not report.get('failure')
                and report.get('errors') == [] and report.get('unknown') == []
                and report.get('liveApisUsed') is False, 'Browser verification failed: ' + name)
        require(report.get('builtIndexSha256') == build_sha and path.stat().st_mtime >= build.stat().st_mtime,
                'Rerun verification against the current build: ' + name)
        payload[f'validation/{name}.json'] = path.read_bytes()
        checked[name] = report
    suite_path = backend / 'target-api/surefire-reports/TEST-com.yuwatang.reservation.ServiceAdministrationIntegrationTest.xml'
    suite = ET.parse(suite_path).getroot()
    require(int(suite.attrib['tests']) >= 6 and all(int(suite.attrib.get(k, 0)) == 0 for k in ('failures', 'errors', 'skipped')),
            'Headquarters/scope/atomicity backend tests are required')
    require(suite_path.stat().st_mtime >= max(p.stat().st_mtime for p in (backend / 'src').rglob('*') if p.is_file()),
            'Backend test report predates sources')
    java = PACKAGE.read_tar(backend / 'releases' / f'yuhetang-java-docker-{release}.tar.gz', f'yuhetang-java-docker-{release}/')
    java_report = json.loads(java['validation.json'])
    tests = java_report['backendTests']
    require(tests['tests'] >= 281 and not any(tests[k] for k in ('failures', 'errors', 'skipped')), 'Full backend tests required')
    require(java['reservation.jar'] == jar.read_bytes() and java_report['backendJarSha256'] == jar_sha
            and java_report['migrationFiles'] == 18, 'Java artifact mismatch')
    with zipfile.ZipFile(jar) as archive:
        require('BOOT-INF/classes/com/yuwatang/reservation/ServiceAdministrationApi.class' in archive.namelist(),
                'Headquarters API missing from Java artifact')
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
    payload['validation/service-administration-tests.xml'] = suite_path.read_bytes()
    payload['validation/source-files.json'] = json_bytes({'admin': source_snapshot(ROOT), 'java': source_snapshot(backend)})
    updater = subprocess.run([sys.executable, '-B', '-X', 'utf8', str(ROOT / 'tools/test_unified_update.py')],
                             cwd=ROOT, capture_output=True, encoding='utf-8')
    require(updater.returncode == 0, updater.stdout + updater.stderr)
    payload['validation/updater-tests.txt'] = (updater.stdout + updater.stderr).encode('utf-8')
    for width in ('desktop', '768', '390', '320'):
        payload[f'preview/headquarters-{width}.png'] = (ROOT / f'backups/service-overview/headquarters-{width}.png').read_bytes()
    payload['docs/总部与门店品项管理.md'] = (ROOT / 'docs/总部与门店品项管理.md').read_bytes()
    payload['validation/summary.json'] = json_bytes({
        'releaseId': release, 'scope': 'admin-and-java', 'builtIndexSha256': build_sha, 'javaJarSha256': jar_sha,
        'backendTests': tests, 'browserChecks': {name: len(report['checks']) for name, report in checked.items()},
        'newMigrationCount': 0, 'cumulativeMigrationCount': 18, 'automaticDataImport': False,
        'liveDeploymentPerformed': False, 'dockerRuntimeTested': False, 'realWechatDeliveryTested': False,
        'miniprogramChangedByThisUpdate': False,
    })
    payload['README.md'] = f'''# 总部统一管理全部门店品项 {release}

本包包含当前累计管理后台与 Java。总部统一查看和控制所有门店品项，各店数据仍独立保存。门店账号的维护范围与权限由总部通过现有 RBAC 分配。

## 使用

进入“品牌与内容”，右上角选“全部门店”，默认显示“全部门店品项”。支持分页、搜索、上下架筛选、单项开关和当前页跨店批量上下架。批量需要确认，有版本冲突时整批不保存。项目仍归属原门店，价格、介绍和历史预约保留。点“进入本店编辑”可继续维护详情；“品牌展示内容”保留原有草稿与发布操作。

总部范围 + services:read 可查看全部门店；增加 services:write 才能操作开关。门店范围账号仅能操作本店，后端会拒绝跨店访问。品牌模板停用后，引用该模板的门店不能单独重新启用。详见 docs/总部与门店品项管理.md。

## 上传与执行

只上传外层 {title}.tar.gz 和同名 .sha256 到 /home/ubuntu，按以下顺序逐行执行：

```bash
cd /home/ubuntu
sha256sum --check {title}.tar.gz.sha256
tar -xzf {title}.tar.gz
sudo bash /home/ubuntu/{title}/update.sh --check
sudo bash /home/ubuntu/{title}/update.sh
```

校验或 --check 报错时先处理输出中的问题，再继续下一行。成功标记为 SUCCESS: SERVER RELEASE {release}，Java Health=healthy。更新后打开 https://mp-admin.hetuonian.cn/admin 并 Ctrl+F5 刷新；手机关闭旧页面再重新进入。

## 更新范围

复用现有 Docker、独立 MySQL、网关、环境配置和上传目录。采用既有整体更新脚本，先构建校验、备份业务库及相关文件，再切换 Java 和发布后台。备份位置以脚本输出为准，一般在 /var/backups/yuhetang-unified/。

本功能新增结构迁移为 0；累计 Java 包含已有 V1–V18 迁移，较旧服务器仅执行缺失的结构迁移。保留已有数据，不初始化、不补导、不清空，不自动操作任何品项开关。现有微信凭证和模板配置继续保留。仅为此次总部品项管理修复，无需重新上传小程序；完整小程序功能不删减。

## 验证

- 管理后台 TypeScript/Vite 构建通过。
- Java API 全量构建测试 {tests['tests']} 项通过，失败/错误/跳过均为 0，含总部范围、只读角色、门店越权、版本冲突和批量原子性。
- 当前后台构建通过总部总览 {len(checked['service-overview']['checks'])} 组、原项目编辑 {len(checked['list-editors']['checks'])} 组、Tour 与资料导入 {len(checked['admin-guides']['checks'])} 组浏览器检查。
- preview/ 为本地实际页面截图；validation/ 含构建哈希、源码快照及验证报告。浏览器使用隔离测试数据，后端使用测试数据库。
- 本地尚未执行线上部署或目标 Docker 运行验证，未连接线上业务库、未发送真实微信消息。本次源码未自动提交推送。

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
