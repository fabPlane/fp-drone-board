#!/usr/bin/env python3
"""Net classes and fab minimums for board.kicad_pro. Run only while no fabPlane session has the
project open (a live KiCad session saves its own copy over hand edits)."""
import json, sys
p = sys.argv[1] if len(sys.argv) > 1 else 'board.kicad_pro'
d = json.load(open(p))
ns = d['net_settings']
base = dict(next(c for c in ns['classes'] if c['name'] == 'Default'))
def cls(name, priority, **kw):
    c = dict(base); c['name'] = name; c['priority'] = priority; c.update(kw); return c
# Power-class clearance stays at the board's 0.1 mm: the routers and the acceptance score use one clearance
# for every class, and IPC-2221 allows 0.1 mm up to 30 V on coated outer layers.
ns['classes'] = [base,
  cls('PWR_HI', 0, track_width=1.0, clearance=0.1, via_diameter=0.8, via_drill=0.4),
  cls('PWR_LO', 1, track_width=0.4, clearance=0.1, via_diameter=0.6, via_drill=0.3),
  # 100 ohm / 90 ohm differential on F.Cu over In1 GND: starting values, to be solved on the fab's stack.
  cls('CSI_100R', 2, track_width=0.127, diff_pair_width=0.127, diff_pair_gap=0.15, diff_pair_via_gap=0.25),
  cls('USB_90R', 3, track_width=0.14, diff_pair_width=0.14, diff_pair_gap=0.13, diff_pair_via_gap=0.25)]
pat = lambda c, names: [{'netclass': c, 'pattern': n} for n in names]
ns['netclass_patterns'] = (pat('PWR_HI', ['VBAT_IN', 'VBAT', '5V', 'VSOM', 'B5V_SW', 'BSOM_SW'])
  + pat('PWR_LO', ['3V3', '3V3_SENS', '3V3A', 'SOM_1V8', 'USB_VBUS', 'FMU_USB_VBUS', 'B3V3_SW'])
  + pat('CSI_100R', ['CSI?_*_P', 'CSI?_*_N'])
  + pat('USB_90R', ['USB_DP', 'USB_DM', 'FMU_USB_DP', 'FMU_USB_DM']))
# 0.2 mm drill vias with a 0.125 mm ring next to 0.1 mm-clearance tracks sit 0.225 mm from the hole.
d['board']['design_settings']['rules']['min_hole_clearance'] = 0.2
json.dump(d, open(p, 'w'), indent=2)
print('classes:', [c['name'] for c in ns['classes']])
