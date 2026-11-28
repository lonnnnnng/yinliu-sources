import pathlib
import subprocess
import sys
import time
import xml.etree.ElementTree as ET

ROOT = pathlib.Path(__file__).resolve().parents[1]
EVIDENCE = ROOT / 'evidence' / 'poco-20261127'
ADB = ['adb', '-s', '31936bb6']

def adb(*args, capture=True):
    return subprocess.run(ADB + list(args), check=True, capture_output=capture).stdout

# long: 每次操作后等待界面稳定再读取节点，防止把旧页面坐标用于新页面。
action = sys.argv[1] if len(sys.argv) > 1 else 'dump'
if action == 'click':
    import re
    adb('shell', 'uiautomator', 'dump', '/sdcard/Download/yinliu-test-ui.xml')
    current = ET.fromstring(adb('shell', 'cat', '/sdcard/Download/yinliu-test-ui.xml'))
    label = ' '.join(sys.argv[2:])
    matches = [n for n in current.iter('node') if (n.get('text') or n.get('content-desc')) == label]
    if len(matches) != 1:
        raise RuntimeError('当前界面必须恰好匹配一个节点: ' + label)
    x1, y1, x2, y2 = map(int, re.findall(r'\d+', matches[0].get('bounds')))
    adb('shell', 'input', 'tap', str((x1 + x2) // 2), str((y1 + y2) // 2))
elif action == 'tap':
    adb('shell', 'input', 'tap', sys.argv[2], sys.argv[3])
elif action == 'key':
    adb('shell', 'input', 'keyevent', sys.argv[2])
elif action == 'swipe':
    adb('shell', 'input', 'swipe', *sys.argv[2:])
elif action == 'text':
    adb('shell', 'input', 'text', sys.argv[2])
elif action == 'media':
    output = adb('shell', 'dumpsys', 'media_session').decode()
    name = sys.argv[2] if len(sys.argv) > 2 else 'current-media'
    (EVIDENCE / (name + '.txt')).write_text(output)
    for line in output.splitlines():
        if any(key in line for key in ['package=com.lonnnnnng.musicplayer', 'state=PlaybackState', 'metadata:']):
            print(line)
    sys.exit()
elif action == 'screen':
    name = sys.argv[2] if len(sys.argv) > 2 else 'current'
    path = EVIDENCE / (name + '.png')
    path.write_bytes(adb('exec-out', 'screencap', '-p'))
    print(path)
    sys.exit()

if action != 'dump':
    time.sleep(0.7)
adb('shell', 'uiautomator', 'dump', '/sdcard/Download/yinliu-test-ui.xml')
raw = adb('shell', 'cat', '/sdcard/Download/yinliu-test-ui.xml')
(EVIDENCE / 'current.xml').write_bytes(raw)
for node in ET.fromstring(raw).iter('node'):
    label = node.get('text') or node.get('content-desc')
    if label:
        print(label, node.get('bounds'))
