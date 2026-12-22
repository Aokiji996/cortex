# Presses keys on an X display, and moves the pointer first: with no window manager the keys go to the window under it.
# Ported from the older Hub Review 0.13.8 (test/host/keys.py), without its click on a coloured button.
# usage: keys.py <x> <y> <key>...   a key is a keysym's name (Return, F5, u), or a chord of them (ctrl+alt+u)
#   <chord>~<seconds>      the chord held down that long: the display repeats the key as a keyboard does
#   <chord>*<n>@<ms>       the chord's last key pressed n times, <ms> apart, the others held meanwhile
#   ms:<n>                 waits n milliseconds, in place of the 0.2 s that follows a key otherwise (a key pressed n ms after the one before)
#   wait:stdin             sends the following key as soon as a line arrives on standard input
#   --no-motion            the pointer stays where it is
# With no key it only says whether keys can be pressed here: it ends with 0 when the display opens.
# It runs on the display DISPLAY names and on no other: the run sets that to a display of its own.
import ctypes, sys, time
x = ctypes.CDLL('libX11.so.6'); t = ctypes.CDLL('libXtst.so.6')
x.XOpenDisplay.restype = ctypes.c_void_p
x.XStringToKeysym.restype = ctypes.c_ulong
x.XKeysymToKeycode.argtypes = [ctypes.c_void_p, ctypes.c_ulong]
x.XFlush.argtypes = [ctypes.c_void_p]
t.XTestFakeKeyEvent.argtypes = [ctypes.c_void_p, ctypes.c_uint, ctypes.c_int, ctypes.c_ulong]
t.XTestFakeMotionEvent.argtypes = [ctypes.c_void_p, ctypes.c_int, ctypes.c_int, ctypes.c_int, ctypes.c_ulong]
d = x.XOpenDisplay(None)
if not d: sys.exit('no display')
if len(sys.argv) < 3: sys.exit(0)  # (asked only whether keys can be pressed here)

said_all = sys.argv[3:]
if '--no-motion' in said_all: said_all.remove('--no-motion')
else:
    t.XTestFakeMotionEvent(d, -1, int(sys.argv[1]), int(sys.argv[2]), 0); x.XFlush(d); time.sleep(0.3)
HELD = {'ctrl': 'Control_L', 'alt': 'Alt_L', 'shift': 'Shift_L'}

def code(name):
    sym = x.XStringToKeysym(HELD.get(name, name).encode())
    if not sym: sys.exit('no such key: ' + name)
    c = x.XKeysymToKeycode(d, sym)
    if not c: sys.exit('this keyboard has no key for: ' + name)
    return c

for i, said in enumerate(said_all):
    if said == 'wait:stdin':
        if not sys.stdin.readline(): sys.exit('no line came on standard input')
        continue
    if said.startswith('ms:'):
        time.sleep(int(said[3:]) / 1000); continue
    chord, _, held = said.partition('~')
    chord, _, taps = chord.partition('*')
    codes = [code(name) for name in chord.split('+')]
    count, _, gap = taps.partition('@')
    for c in codes[:-1]: t.XTestFakeKeyEvent(d, c, 1, 0)
    for n in range(int(count or 1)):
        if n: time.sleep(int(gap) / 1000)
        t.XTestFakeKeyEvent(d, codes[-1], 1, 0); x.XFlush(d)
        if held: time.sleep(float(held))
        t.XTestFakeKeyEvent(d, codes[-1], 0, 0); x.XFlush(d)
    for c in reversed(codes[:-1]): t.XTestFakeKeyEvent(d, c, 0, 0)
    x.XFlush(d)
    if not (i + 1 < len(said_all) and (said_all[i + 1].startswith('ms:') or said_all[i + 1] == 'wait:stdin')): time.sleep(0.2)
