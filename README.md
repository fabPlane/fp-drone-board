# QCS6490 carrier for a PX4 drone

A 90 x 64 mm, 6-layer carrier board: a QCS6490 system-on-module as the companion computer and an
STM32H743 flight controller running PX4 on the same board. A fabPlane (fabdesk) project.

**Status: work in progress. Routed, not yet clean. Do not fabricate.**

Board checks on `board.kicad_pcb` (fabPlane `board_check`, 2026-12-01): every connection routed (0 open),
schematic and board agree, power track widths pass, fixed parts in place. Still failing: 5 DRC errors and 4 of 12
differential pairs not coupled (see Known gaps).

![top](docs/board-top.png)

## What is on it

- **SoM interface:** two 80-pin Hirose DF40 receptacles on the bottom side (J1 power and low-speed IO, J2 two 4-lane MIPI CSI ports).
- **Flight controller:** STM32H743VIT6, 16 MHz crystal, ICM-20602 and BMI088 IMUs, MS5611 barometer, microSD for logs.
- **SoM to flight controller:** UART with flow control through a 1.8 V / 3.3 V translator; the SoM can reset the flight controller.
- **Cameras:** two 22-pin 0.5 mm FFC connectors (Raspberry Pi 4-lane pinout) with 1.8 V / 3.3 V translators for control lines.
- **Power:** XT30 input for 2S-6S, INA226 monitor, two LMR33630 bucks (5 V and 3.8 V for the SoM), a 3.3 V buck.
- **Connectors (JST-GH, Pixhawk order):** GPS, TELEM1, I2C, RC, 8 motor outputs, 2 x CAN, debug, flight-controller USB, fan; USB-C for the SoM.

## Files

| Path | What it is |
| --- | --- |
| `design/gen-netlist.ts` | The source of the circuit. `bun design/gen-netlist.ts` writes `circuit.netlist.json` and `design/layout-groups.json`. |
| `circuit.netlist.json` | The netlist fabPlane's `circuit_build` compiles. |
| `board.kicad_pcb`, `board.kicad_sch`, `board.kicad_pro`, `board.kicad_dru` | The routed KiCad board (connectors and main ICs placed by hand, the rest by the placer; routed by TraceMaker and KiCadRoutingTools), generated schematic, project and rules. |
| `docs/board-*.png` | Pictures of the top, bottom and inner signal layers. |
| `design/project-rules.py` | Net classes and fab minimums for `board.kicad_pro`. Run it only while no fabPlane session has the project open. |
| `design/symbol-pins.json` | Pin lists of the symbols used, for the generator's no-connects. |
| `.fabdesk/board/requirements/` | The board's acceptance requirements from `board_check` onboarding. |
| `.fabdesk/board/layout/groups.json` | Placement groups (which passives belong to which IC). |

## Known gaps

- **The SoM pinout is a placeholder.** The DF40 pin assignment was chosen for this carrier, not taken from a module datasheet. Remap J1 and J2 to the chosen QCS6490 module before anything else.
- **5 DRC errors.** Four hole-clearance markers inside the USB-C footprint itself (its shell pads against its own locating holes). One "items not allowed" marker on the ground via at J3's mounting pad (73.1, 2.6): no keep-out is drawn there, and the microSD and BMI088 footprints' keep-out areas have coordinates far off the board in the file, so this may be a misplaced footprint keep-out rather than a real conflict. Not resolved.
- **4 differential pairs routed apart** (CSI0 clock, D1, D2; CSI1 D2): connected, but the two halves run separately for part of their length. The router could not couple them through the 0.4 mm connector fan-out; they need hand routing or a placement change.
- **Vias in pads.** The router placed about 200 vias in solder pads. The requirements record a decision to order epoxy-filled, copper-capped vias; that decision was made by the agent and needs the owner's confirmation.
- **Power tracks too thin for the declared currents** (review heating check, 1 mm tracks today): 5V, VSOM and BSOM_SW want at least 1.13 mm; B5V_SW 2.25 mm; VBAT_IN 3.75 mm. They need pours or wider tracks.
- **Design review open:** 21 of 58 findings open, 4 must-fix (`docs/review-2026-12-01.md`; it predates the silkscreen pass). Among them: decoupling capacitors C38 and C40 sit too far from their STM32 supply pins, and there are a few dangling stubs and vias.
- **Silkscreen:** 130 reference labels placed clean; 10 are hidden because nothing fits (C49, C51, R3, R4, R10, R20, R28, R30, R32, R39).
- **No release package.** BOM choices, the fab stack-up and Gerbers are not done.
- **Impedance not solved.** Differential pair width and gap (CSI 100 ohm, USB 90 ohm) are starting values, not solved on a fab stack-up.
- **To check against datasheets:** camera connector contact numbering and cable orientation, USB-C CC handling (5.1 k pull-downs are fitted and CC also goes to the SoM), inductor saturation current on the 5 V and 3.8 V bucks, the TVS clamp voltage against the bucks' 38 V limit at 6S.
- **No per-port current limiting** on the 5 V peripheral outputs.
- `SOM_RESET_N` is brought to J1 but connects to nothing on the carrier.

## Building

Open the folder as a project in fabPlane. `circuit_build` compiles the netlist; the board workflow
(`board_check`, then `board_route` check, place, rank, route) takes it from there. A 6-layer build
needs a fabdesk that applies `board.copperLayers` (fabPlane/fabdesk branch `claude/kind-cannon-1bkeqp` or later).
