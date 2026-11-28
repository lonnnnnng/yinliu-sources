#!/usr/bin/env python3
"""ADB 设备选择、scrcpy 启动与 macOS 镜像窗口封装。作者：long。"""

import argparse
import json
import os
from pathlib import Path
import plistlib
import shlex
import shutil
import subprocess
import sys
import uuid


class DebugError(Exception):
    pass


def executable(name):
    path = shutil.which(name)
    if not path:
        raise DebugError(f"PATH 中找不到 {name}，请先检查本机安装与路径。")
    return path


def devices(adb):
    result = subprocess.run([adb, "devices", "-l"], capture_output=True, text=True, timeout=15)
    if result.returncode:
        raise DebugError(f"adb devices -l 失败：{result.stderr.strip()}")
    found = []
    for line in result.stdout.splitlines():
        fields = line.split()
        if not fields or line.startswith(("List of devices", "*")):
            continue
        if len(fields) < 2:
            continue
        attributes = dict(item.split(":", 1) for item in fields[2:] if ":" in item)
        found.append({"serial": fields[0], "state": fields[1],
                      "model": attributes.get("model", "未知型号").replace("_", " ")})
    return found


def select_device(found, serial=None):
    # long：离线或未授权设备也计入候选，避免只剩一台可用时误选用户并未指定的手机。
    if not found:
        raise DebugError("没有连接设备；请连接手机并完成 USB 调试授权。")
    if serial is None:
        if len(found) != 1:
            choices = "\n".join(f"  {d['model']} | {d['serial']} | {d['state']}" for d in found)
            raise DebugError(f"检测到多台设备，请让用户选择，并用 --serial 传入选择结果：\n{choices}")
        selected = found[0]
    else:
        selected = next((d for d in found if d["serial"] == serial), None)
        if selected is None:
            raise DebugError(f"指定设备未连接：{serial}；不会改用其他设备。")
    if selected["state"] != "device":
        raise DebugError(f"设备 {selected['serial']} 当前为 {selected['state']}，请恢复连接或完成授权。")
    return selected


def checked_options(options):
    args = options[1:] if options and options[0] == "--" else options
    blocked = {"--serial", "--select-usb", "--select-tcpip", "--tcpip", "--otg"}
    for arg in args:
        # long：扩展参数只能调整镜像，不能绕过已选择的 serial；仅接受长选项以排除组合短选项。
        if arg == "--" or arg.split("=", 1)[0] in blocked or (arg.startswith("-") and not arg.startswith("--")):
            raise DebugError(f"不接受设备选择参数、OTG 或短选项：{arg}。扩展参数请用 scrcpy 长选项。")
    return args


def mirror_args(selected, audio, extra, title=None):
    args = [f"--serial={selected['serial']}"]
    if not audio:
        args.append("--no-audio")
    if title:
        args.append(f"--window-title={title}")
    return args + checked_options(extra)


def create_app(args, adb, scrcpy, selected):
    if sys.platform != "darwin":
        raise DebugError("mac-app 仅适用于 macOS；其他平台请使用 mirror。")
    output = Path(args.output).expanduser().absolute()
    if output.suffix != ".app" or not output.parent.is_dir():
        raise DebugError("输出必须是父目录已存在的 .app 路径。")
    if os.path.lexists(output):
        raise DebugError(f"输出已存在，不会覆盖：{output}")
    # long：将同一安装版本的客户端和服务端一起复制，防止 Homebrew 更新后两端协议不匹配。
    native = Path(scrcpy).resolve()
    server = Path(args.server).expanduser() if args.server else native.parent.parent / "share/scrcpy/scrcpy-server"
    if not server.is_file():
        raise DebugError("找不到匹配版本 scrcpy-server；请通过 --server 指定当前安装的服务端文件。")
    title = args.title or f"Android Debug - {selected['serial']}"
    scrcpy_args = mirror_args(selected, args.audio, args.options, title)
    bundle_id = "local.long.android-debug." + uuid.uuid4().hex
    log_dir = Path.home() / "Library/Logs/AndroidDeviceDebug" / bundle_id
    info = {"CFBundleName": title, "CFBundleDisplayName": title,
            "CFBundleIdentifier": bundle_id, "CFBundleExecutable": "launch",
            "CFBundlePackageType": "APPL", "CFBundleVersion": "1.0",
            "NSHighResolutionCapable": True}
    output.mkdir()
    binary_dir = output / "Contents/MacOS"
    resources = output / "Contents/Resources"
    binary_dir.mkdir(parents=True)
    resources.mkdir()
    shutil.copy2(native, binary_dir / "scrcpy")
    shutil.copy2(server, resources / "scrcpy-server")
    shutil.copy2(__file__, resources / "android_debug.py")
    (output / "Contents/Info.plist").write_bytes(plistlib.dumps(info))
    config = {"adb": adb, "selected": selected, "scrcpy_args": scrcpy_args,
              "log_dir": str(log_dir), "bundle_id": bundle_id}
    (resources / "session.json").write_text(json.dumps(config, ensure_ascii=False, indent=2))
    # long：GUI 启动不继承终端环境；显式保存当前 Python 与 ADB 路径，避免打开后无窗口却没有诊断。
    launch = "#!/bin/sh\nexec " + shlex.join([executable("python3"), str(resources / "android_debug.py"),
                                               "_app-run", str(output)]) + "\n"
    (binary_dir / "launch").write_text(launch)
    (binary_dir / "launch").chmod(0o755)
    print(json.dumps({"app": str(output), "bundle_id": bundle_id, "selected": selected,
                      "log": str(log_dir / "session.log"), "pid_file": str(log_dir / "session.pid"),
                      "open_command": shlex.join(["open", str(output)])}, ensure_ascii=False, indent=2))


def run_app(output):
    app = Path(output)
    resources = app / "Contents/Resources"
    config = json.loads((resources / "session.json").read_text())
    log_dir = Path(config["log_dir"])
    log_dir.mkdir(parents=True, exist_ok=True)
    with (log_dir / "session.log").open("a", buffering=1) as log:
        os.dup2(log.fileno(), 1)
        os.dup2(log.fileno(), 2)
        # long：窗口复用时重新核对已固定的设备；拔掉手机后不能自动跳到另一台。
        selected = select_device(devices(config["adb"]), config["selected"]["serial"])
        print(json.dumps({"selected": selected, "pid": os.getpid()}, ensure_ascii=False), flush=True)
        (log_dir / "session.pid").write_text(str(os.getpid()))
        env = os.environ.copy()
        env["ADB"] = config["adb"]
        env["SCRCPY_SERVER_PATH"] = str(resources / "scrcpy-server")
        native = str(app / "Contents/MacOS/scrcpy")
        os.execve(native, [native] + config["scrcpy_args"], env)


def main():
    if len(sys.argv) == 3 and sys.argv[1] == "_app-run":
        run_app(sys.argv[2])
        return
    parser = argparse.ArgumentParser(description="单台设备直接使用，多台由用户选定；不保存默认手机。")
    commands = parser.add_subparsers(dest="command", required=True)
    commands.add_parser("devices", help="只读取 adb devices -l 并列出型号、serial、状态")
    for name in ["mirror", "mac-app"]:
        sub = commands.add_parser(name)
        sub.add_argument("--serial", help="多设备时传入用户选择的 serial")
        sub.add_argument("--audio", action="store_true", help="启用音频；默认关闭")
        if name == "mirror":
            sub.add_argument("--dry-run", action="store_true", help="只输出所选设备与命令，不启动镜像")
        else:
            sub.add_argument("--output", required=True, help="新建的 .app 路径，不覆盖现有文件")
            sub.add_argument("--title", help="桌面工具中显示的应用名称")
            sub.add_argument("--server", help="可选：与当前 scrcpy 匹配的 scrcpy-server 文件")
        sub.add_argument("options", nargs=argparse.REMAINDER, help="-- 后传 scrcpy 长选项，不能更换设备")
    args = parser.parse_args()
    adb = executable("adb")
    found = devices(adb)
    if args.command == "devices":
        print(json.dumps(found, ensure_ascii=False, indent=2))
        return
    selected = select_device(found, args.serial)
    scrcpy = executable("scrcpy")
    if args.command == "mac-app":
        create_app(args, adb, scrcpy, selected)
    else:
        command = [scrcpy] + mirror_args(selected, args.audio, args.options)
        print(json.dumps({"selected": selected, "command": command}, ensure_ascii=False, indent=2), flush=True)
        if not args.dry_run:
            env = os.environ.copy()
            env["ADB"] = adb
            os.execve(scrcpy, command, env)


if __name__ == "__main__":
    try:
        main()
    except (DebugError, OSError, ValueError, subprocess.TimeoutExpired) as error:
        print(f"ERROR: {error}", file=sys.stderr)
        sys.exit(2)
