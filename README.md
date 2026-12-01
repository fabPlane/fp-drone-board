# QCS6490 carrier for a PX4 drone

A 90 x 64 mm, 6-layer carrier board: a QCS6490 system-on-module as the companion computer and an
STM32H743 flight controller running PX4 on the same board. A fabPlane (fabdesk) project.

**Status: work in progress. Placed, not routed. Do not fabricate.**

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
| `board.kicad_pcb`, `board.kicad_sch`, `board.kicad_pro` | The built KiCad board (connectors and main ICs placed by hand, small parts not yet placed), generated schematic, project. |
| `design/project-rules.py` | Net classes and fab minimums for `board.kicad_pro`. Run it only while no fabPlane session has the project open. |
| `design/symbol-pins.json` | Pin lists of the symbols used, for the generator's no-connects. |
| `.fabdesk/board/requirements/` | The board's acceptance requirements from `board_check` onboarding. |
| `.fabdesk/board/layout/groups.json` | Placement groups (which passives belong to which IC). |

## Known gaps

- **The SoM pinout is a placeholder.** The DF40 pin assignment was chosen for this carrier, not taken from a module datasheet. Remap J1 and J2 to the chosen QCS6490 module before anything else.
- **Not routed.** Placement seeds routed with 10-23 connections open in trial runs; no layout has been accepted.
- **Impedance not solved.** Differential pair width and gap (CSI 100 ohm, USB 90 ohm) are starting values, not solved on a fab stack-up.
- **To check against datasheets:** camera connector contact numbering and cable orientation, USB-C CC handling (5.1 k pull-downs are fitted and CC also goes to the SoM), inductor saturation current on the 5 V and 3.8 V bucks, the TVS clamp voltage against the bucks' 38 V limit at 6S.
- **No per-port current limiting** on the 5 V peripheral outputs.
- `SOM_RESET_N` is brought to J1 but connects to nothing on the carrier.

## Building

Open the folder as a project in fabPlane. `circuit_build` compiles the netlist; the board workflow
(`board_check`, then `board_route` check, place, rank, route) takes it from there. A 6-layer build
needs a fabdesk that applies `board.copperLayers` (fabPlane/fabdesk branch `claude/kind-cannon-1bkeqp` or later).
