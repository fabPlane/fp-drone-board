#!/usr/bin/env bun
/**
 * QCS6490 SoM carrier + integrated PX4 flight controller (STM32H743).
 * Generates circuit.netlist.json for fabPlane's circuit_build.
 *
 *   bun design/gen-netlist.ts
 *
 * The SoM mates through two 80-pin Hirose DF40 receptacles (J1 power/low-speed, J2 MIPI CSI).
 * The DF40 pin assignment is CARRIER-DEFINED: it must be remapped to the chosen QCS6490 SoM's
 * datasheet (or an adapter made) before fabrication.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

type Comp = {
  ref: string;
  value: string;
  footprint: string;
  libSource?: { lib: string; part: string };
  fields?: Record<string, string>;
};
const components: Comp[] = [];
const nets = new Map<string, { ref: string; pin: string }[]>();
const counters = new Map<string, number>();

function next(prefix: string): string {
  const n = (counters.get(prefix) ?? 0) + 1;
  counters.set(prefix, n);
  return `${prefix}${n}`;
}
/** Placement groups: every part created after group(name, anchor) belongs to it. */
const groups = new Map<string, { anchor: string; refs: string[] }>();
let currentGroup = "";
function group(name: string, anchor: string) {
  currentGroup = name;
  if (!groups.has(name)) groups.set(name, { anchor, refs: [] });
}
function comp(ref: string, value: string, footprint: string, lib: string, part: string, fields?: Record<string, string>) {
  if (components.some((c) => c.ref === ref)) throw new Error(`duplicate ref ${ref}`);
  if (currentGroup) groups.get(currentGroup)!.refs.push(ref);
  components.push({ ref, value, footprint, libSource: { lib, part }, ...(fields ? { fields } : {}) });
  return ref;
}
/** Connect pins: net("3V3", "U1.11", "C4.1"). */
function net(name: string, ...pins: string[]) {
  const list = nets.get(name) ?? [];
  for (const p of pins) {
    const i = p.indexOf(".");
    const ref = p.slice(0, i);
    const pin = p.slice(i + 1);
    if (!components.some((c) => c.ref === ref)) throw new Error(`net ${name}: unknown ref ${ref}`);
    for (const [other, nodes] of nets)
      if (nodes.some((n) => n.ref === ref && n.pin === pin) && other !== name)
        throw new Error(`pin ${p} already on ${other}, cannot join ${name}`);
    if (!list.some((n) => n.ref === ref && n.pin === pin)) list.push({ ref, pin });
  }
  nets.set(name, list);
}

const FP = {
  c0402: "Capacitor_SMD:C_0402_1005Metric",
  c0603: "Capacitor_SMD:C_0603_1608Metric",
  c0805: "Capacitor_SMD:C_0805_2012Metric",
  c1210: "Capacitor_SMD:C_1210_3225Metric",
  r0402: "Resistor_SMD:R_0402_1005Metric",
  r0603: "Resistor_SMD:R_0603_1608Metric",
  r2512: "Resistor_SMD:R_2512_6332Metric",
  l0603: "Inductor_SMD:L_0603_1608Metric",
  led: "LED_SMD:LED_0603_1608Metric",
  gh: (n: number) =>
    `Connector_JST:JST_GH_SM${String(n).padStart(2, "0")}B-GHS-TB_1x${String(n).padStart(2, "0")}-1MP_P1.25mm_Horizontal`,
};

function C(value: string, a: string, b: string, fp = FP.c0402) {
  const ref = comp(next("C"), value, fp, "Device", "C");
  net(a, `${ref}.1`);
  net(b, `${ref}.2`);
  return ref;
}
function R(value: string, a: string, b: string, fp = FP.r0402) {
  const ref = comp(next("R"), value, fp, "Device", "R");
  net(a, `${ref}.1`);
  net(b, `${ref}.2`);
  return ref;
}
/** JST-GH horizontal connector; pins[i] is the net of pin i+1 (null = no connect). */
function GH(ref: string, value: string, pins: (string | null)[]) {
  comp(ref, value, FP.gh(pins.length), "Connector_Generic_MountingPin", `Conn_01x${String(pins.length).padStart(2, "0")}_MountingPin`);
  pins.forEach((p, i) => p && net(p, `${ref}.${i + 1}`));
  net("GND", `${ref}.MP`);
}

// ───────────────────────── Power input, monitor ─────────────────────────
group("power_in", "U10");
comp("J10", "XT30PW-M 2S-6S", "Connector_AMASS:AMASS_XT30PW-M_1x02_P2.50mm_Horizontal", "Connector_Generic", "Conn_01x02");
// AMASS_XT30PW-M footprint: pad 1 (square) is marked "-", pad 2 (round) is "+".
net("GND", "J10.1");
net("VBAT_IN", "J10.2");
comp("D1", "SMAJ26A", "Diode_SMD:D_SMA", "Diode", "SMAJ26A");
net("VBAT_IN", "D1.1");
net("GND", "D1.2");
comp("R1", "2m 1%", FP.r2512, "Device", "R");
counters.set("R", 1);
net("VBAT_IN", "R1.1");
net("VBAT", "R1.2");
comp("U10", "INA226", "Package_SO:VSSOP-10_3x3mm_P0.5mm", "Sensor_Energy", "INA226");
net("VBAT_IN", "U10.10");
net("VBAT", "U10.9", "U10.8");
net("3V3", "U10.6");
net("GND", "U10.7", "U10.1", "U10.2"); // A0=A1=GND -> 0x40
net("FMU_I2C2_SDA", "U10.4");
net("FMU_I2C2_SCL", "U10.5");
C("100n", "3V3", "GND");

// ───────────────────────── Bucks ─────────────────────────
function lmr33630(ref: string, out: string, rfbb: string, lval: string, tag: string) {
  group(tag.toLowerCase(), ref);
  comp(ref, "LMR33630ADDA", "Package_SO:Texas_HSOP-8-1EP_3.9x4.9mm_P1.27mm_ThermalVias", "Regulator_Switching", "LMR33630ADDA");
  net("VBAT", `${ref}.2`);
  net("GND", `${ref}.1`, `${ref}.9`);
  C("10u 50V", "VBAT", "GND", FP.c1210);
  C("10u 50V", "VBAT", "GND", FP.c1210);
  C("100n 50V", "VBAT", "GND", FP.c0603);
  R("100k", "VBAT", `${tag}_EN`);
  net(`${tag}_EN`, `${ref}.3`);
  C("1u", `${tag}_VCC`, "GND", FP.c0603);
  net(`${tag}_VCC`, `${ref}.6`);
  C("100n", `${tag}_BOOT`, `${tag}_SW`, FP.c0603);
  net(`${tag}_BOOT`, `${ref}.7`);
  net(`${tag}_SW`, `${ref}.8`);
  const l = comp(next("L"), lval, "Inductor_SMD:L_Bourns_SRP5030T", "Device", "L");
  net(`${tag}_SW`, `${l}.1`);
  net(out, `${l}.2`);
  R("100k 1%", out, `${tag}_FB`);
  R(rfbb, `${tag}_FB`, "GND");
  net(`${tag}_FB`, `${ref}.5`);
  C("22u 16V", out, "GND", FP.c1210);
  C("22u 16V", out, "GND", FP.c1210);
  C("22u 16V", out, "GND", FP.c1210);
  R("100k", out, `${tag}_PG`);
  net(`${tag}_PG`, `${ref}.4`);
}
lmr33630("U11", "5V", "24.9k 1%", "6.8u", "B5V"); // 1.0 V * (1 + 100/24.9) = 5.02 V
lmr33630("U12", "VSOM", "35.7k 1%", "4.7u", "BSOM"); // 1.0 V * (1 + 100/35.7) = 3.80 V

// 5 V -> 3V3 (FMU, sensors, CAN, SD): TLV62569, 1 A
group("b3v3", "U13");
comp("U13", "TLV62569DBV", "Package_TO_SOT_SMD:SOT-23-5", "Regulator_Switching", "TLV62569DBV");
net("5V", "U13.4", "U13.1");
net("GND", "U13.2");
net("B3V3_SW", "U13.3");
net("B3V3_FB", "U13.5");
{
  const l = comp(next("L"), "2.2u", "Inductor_SMD:L_0805_2012Metric", "Device", "L");
  net("B3V3_SW", `${l}.1`);
  net("3V3", `${l}.2`);
}
R("453k 1%", "3V3", "B3V3_FB"); // 0.6 V * (1 + 453/100) = 3.32 V
R("100k 1%", "B3V3_FB", "GND");
C("10u", "5V", "GND", FP.c0805);
C("22u", "3V3", "GND", FP.c0805);
C("22u", "3V3", "GND", FP.c0805);

// Filtered sensor and analog rails
function bead(a: string, b: string) {
  const fb = comp(next("FB"), "600R@100MHz", FP.l0603, "Device", "FerriteBead_Small");
  net(a, `${fb}.1`);
  net(b, `${fb}.2`);
}
bead("3V3", "3V3_SENS");
C("10u", "3V3_SENS", "GND", FP.c0805);
bead("3V3", "3V3A");
C("1u", "3V3A", "GND");
C("100n", "3V3A", "GND");

// ───────────────────────── SoM connectors ─────────────────────────
group("som", "J1");
const DF40 = "Connector_Hirose_DF40:Hirose_DF40C-80DS-0.4V_2x40_P0.4mm";
comp("J1", "DF40C-80DS SoM power/IO", DF40, "Connector_Generic", "Conn_02x40_Odd_Even");
comp("J2", "DF40C-80DS SoM MIPI-CSI", DF40, "Connector_Generic", "Conn_02x40_Odd_Even");
const j1: Record<number, string> = {
  17: "SOM_1V8", 18: "SOM_1V8",
  19: "SOM_PWR_KEY_N", 20: "SOM_RESET_N", 21: "SOM_FORCE_USB_BOOT", 22: "USB_VBUS",
  23: "SOM_DBG_TX", 24: "SOM_DBG_RX",
  25: "SOM_FMU_TX", 26: "SOM_FMU_RX", 27: "SOM_FMU_CTS", 28: "SOM_FMU_RTS",
  29: "GND", 30: "GND", 31: "USB_DP", 32: "GND", 33: "USB_DM", 34: "GND",
  35: "USB_CC1", 36: "USB_CC2",
  37: "SOM_CCI0_SCL", 38: "SOM_CCI0_SDA", 39: "SOM_CCI1_SCL", 40: "SOM_CCI1_SDA",
  41: "SOM_CAM0_EN", 42: "SOM_CAM1_EN", 43: "SOM_FMU_RST_REQ",
};
for (let p = 1; p <= 8; p++) j1[p] = "VSOM";
for (let p = 9; p <= 16; p++) j1[p] = "GND";
for (let p = 73; p <= 80; p++) j1[p] = "GND";
for (const [p, n] of Object.entries(j1)) net(n, `J1.${p}`);

// J2: CSI0 on the odd row, CSI1 on the even row, ground-signal-signal-ground.
const lanes = ["CLK", "D0", "D1", "D2", "D3"];
for (const [cam, first] of [["CSI0", 1], ["CSI1", 2]] as const) {
  let p = first;
  for (const lane of lanes) {
    net("GND", `J2.${p}`);
    net(`${cam}_${lane}_P`, `J2.${p + 2}`);
    net(`${cam}_${lane}_N`, `J2.${p + 4}`);
    p += 6;
  }
  net("GND", `J2.${p}`);
}
for (let p = 73; p <= 80; p++) net("GND", `J2.${p}`);

// SoM supply bulk and 1V8 reference decoupling
C("22u 16V", "VSOM", "GND", FP.c1210);
C("100n", "VSOM", "GND");
C("100n", "VSOM", "GND");
C("1u", "SOM_1V8", "GND");

// SoM buttons and debug UART (1.8 V levels)
comp("SW1", "PWR", "Button_Switch_SMD:SW_SPST_B3U-1000P", "Switch", "SW_Push");
net("SOM_PWR_KEY_N", "SW1.1");
net("GND", "SW1.2");
comp("SW2", "EDL", "Button_Switch_SMD:SW_SPST_B3U-1000P", "Switch", "SW_Push");
net("SOM_FORCE_USB_BOOT", "SW2.1");
net("EDL_PU", "SW2.2");
R("1k", "EDL_PU", "SOM_1V8");
GH("J3", "SoM debug UART 1V8", ["SOM_DBG_TX", "SOM_DBG_RX", "GND"]);

// ───────────────────────── SoM USB-C (USB 2.0: adb / fastboot / EDL) ─────────────────────────
group("som_usb", "U20");
comp("J4", "USB4105-GF-A", "Connector_USB:USB_C_Receptacle_GCT_USB4105-xx-A_16P_TopMnt_Horizontal", "Connector", "USB_C_Receptacle_USB2.0_16P");
net("GND", "J4.A1", "J4.A12", "J4.B1", "J4.B12", "J4.S1");
net("USB_VBUS", "J4.A4", "J4.A9", "J4.B4", "J4.B9");
net("USB_CC1", "J4.A5");
net("USB_CC2", "J4.B5");
net("USB_DP", "J4.A6", "J4.B6");
net("USB_DM", "J4.A7", "J4.B7");
R("5.1k", "USB_CC1", "GND");
R("5.1k", "USB_CC2", "GND");
C("1u 25V", "USB_VBUS", "GND", FP.c0603);
comp("U20", "USBLC6-2SC6", "Package_TO_SOT_SMD:SOT-23-6", "Power_Protection", "USBLC6-2SC6");
net("USB_DP", "U20.1", "U20.6");
net("USB_DM", "U20.3", "U20.4");
net("USB_VBUS", "U20.5");
net("GND", "U20.2");

// ───────────────────────── Cameras (22-pin 0.5 mm, Raspberry Pi 4-lane pinout) ─────────────────────────
function camera(ref: string, csi: string, lvl: string, cci: string, en: string) {
  group(csi.toLowerCase(), lvl);
  comp(ref, `${csi} 22p FFC`, "Connector_FFC-FPC:Hirose_FH12-22S-0.5SH_1x22-1MP_P0.50mm_Horizontal", "Connector_Generic_MountingPin", "Conn_01x22_MountingPin");
  const pins: (string | null)[] = [
    "GND", `${csi}_D0_N`, `${csi}_D0_P`, "GND", `${csi}_D1_N`, `${csi}_D1_P`, "GND",
    `${csi}_CLK_N`, `${csi}_CLK_P`, "GND", `${csi}_D2_N`, `${csi}_D2_P`, "GND",
    `${csi}_D3_N`, `${csi}_D3_P`, "GND", `${csi}_EN_3V3`, null, "GND",
    `${csi}_SCL_3V3`, `${csi}_SDA_3V3`, "3V3",
  ];
  pins.forEach((p, i) => p && net(p, `${ref}.${i + 1}`));
  net("GND", `${ref}.MP`);
  C("100n", "3V3", "GND");
  // 1.8 V SoM CCI/GPIO <-> 3.3 V camera side (open-drain capable translator)
  comp(lvl, "TXS0104EPW", "Package_SO:TSSOP-14_4.4x5mm_P0.65mm", "Logic_LevelTranslator", "TXS0104EPW");
  net("SOM_1V8", `${lvl}.1`, `${lvl}.8`); // VCCA, OE (referenced to VCCA)
  net("3V3", `${lvl}.14`);
  net("GND", `${lvl}.7`);
  net(`${cci}_SCL`, `${lvl}.2`);
  net(`${cci}_SDA`, `${lvl}.3`);
  net(en, `${lvl}.4`);
  net(`${csi}_SCL_3V3`, `${lvl}.13`);
  net(`${csi}_SDA_3V3`, `${lvl}.12`);
  net(`${csi}_EN_3V3`, `${lvl}.11`);
  C("100n", "SOM_1V8", "GND");
  C("100n", "3V3", "GND");
  R("100k", en, "GND");
}
camera("J5", "CSI0", "U21", "SOM_CCI0", "SOM_CAM0_EN");
camera("J6", "CSI1", "U22", "SOM_CCI1", "SOM_CAM1_EN");

// ───────────────────────── FMU: STM32H743VIT6 ─────────────────────────
group("mcu", "U1");
comp("U1", "STM32H743VIT6", "Package_QFP:LQFP-100_14x14mm_P0.5mm", "MCU_ST_STM32H7", "STM32H743VITx");
net("3V3", "U1.11", "U1.27", "U1.50", "U1.75", "U1.100", "U1.6");
net("GND", "U1.10", "U1.26", "U1.49", "U1.74", "U1.99", "U1.19");
net("3V3A", "U1.21", "U1.20");
for (let i = 0; i < 5; i++) C("100n", "3V3", "GND");
C("4.7u", "3V3", "GND", FP.c0603);
C("2.2u", "FMU_VCAP1", "GND", FP.c0603);
C("2.2u", "FMU_VCAP2", "GND", FP.c0603);
net("FMU_VCAP1", "U1.48");
net("FMU_VCAP2", "U1.73");
// 16 MHz HSE
comp("Y1", "16MHz 10pF", "Crystal:Crystal_SMD_3225-4Pin_3.2x2.5mm", "Device", "Crystal_GND24");
net("FMU_OSC_IN", "U1.12", "Y1.1");
net("FMU_OSC_OUT", "U1.13", "Y1.3");
net("GND", "Y1.2", "Y1.4");
C("12p", "FMU_OSC_IN", "GND");
C("12p", "FMU_OSC_OUT", "GND");
// Reset / boot
net("FMU_NRST", "U1.14");
C("100n", "FMU_NRST", "GND");
net("FMU_BOOT0", "U1.94");
R("10k", "FMU_BOOT0", "GND");
comp("Q1", "2N7002", "Package_TO_SOT_SMD:SOT-23", "Transistor_FET", "2N7002");
net("SOM_FMU_RST_REQ", "Q1.1");
net("GND", "Q1.2");
net("FMU_NRST", "Q1.3");
R("100k", "SOM_FMU_RST_REQ", "GND");

const mcu: Record<string, number> = {
  // SPI1: ICM-20602
  IMU1_CS: 28 /*PA4*/, IMU1_SCK: 29 /*PA5*/, IMU1_MISO: 30 /*PA6*/, IMU1_MOSI: 31 /*PA7*/, IMU1_INT: 34 /*PB0*/,
  // SPI4: BMI088
  IMU2_SCK: 1 /*PE2*/, IMU2_CS_ACC: 2 /*PE3*/, IMU2_CS_GYRO: 3 /*PE4*/, IMU2_MISO: 4 /*PE5*/, IMU2_MOSI: 5 /*PE6*/,
  IMU2_INT_ACC: 35 /*PB1*/, IMU2_INT_GYRO: 36 /*PB2*/,
  // I2C2 internal (baro, power monitor), I2C1 external (GPS/mag)
  FMU_I2C2_SCL: 46 /*PB10*/, FMU_I2C2_SDA: 47 /*PB11*/, FMU_I2C1_SCL: 95 /*PB8*/, FMU_I2C1_SDA: 96 /*PB9*/,
  // USART1 GPS, USART2 TELEM1, USART3 -> SoM, UART7 console, USART6 RC
  GPS_TX: 92 /*PB6*/, GPS_RX: 93 /*PB7*/,
  TELEM1_TX: 86 /*PD5*/, TELEM1_RX: 87 /*PD6*/, TELEM1_CTS: 84 /*PD3*/, TELEM1_RTS: 85 /*PD4*/,
  FMU_SOM_TX: 55 /*PD8*/, FMU_SOM_RX: 56 /*PD9*/, FMU_SOM_CTS: 58 /*PD11*/, FMU_SOM_RTS: 59 /*PD12*/,
  FMU_DBG_RX: 37 /*PE7*/, FMU_DBG_TX: 38 /*PE8*/,
  RC_TX: 63 /*PC6*/, RC_RX: 64 /*PC7*/,
  // CAN1
  CAN1_RX: 81 /*PD0*/, CAN1_TX: 82 /*PD1*/,
  // Motors: TIM1 CH1-4, TIM2 CH1-4
  M1: 39 /*PE9*/, M2: 41 /*PE11*/, M3: 43 /*PE13*/, M4: 44 /*PE14*/,
  M5: 22 /*PA0*/, M6: 23 /*PA1*/, M7: 24 /*PA2*/, M8: 25 /*PA3*/,
  // SDMMC1
  SD_D0: 65 /*PC8*/, SD_D1: 66 /*PC9*/, SD_D2: 78 /*PC10*/, SD_D3: 79 /*PC11*/, SD_CK: 80 /*PC12*/, SD_CMD: 83 /*PD2*/,
  // USB FS, SWD
  FMU_USB_VBUS_SENSE: 68 /*PA9*/, FMU_USB_DM: 70 /*PA11*/, FMU_USB_DP: 71 /*PA12*/,
  FMU_SWDIO: 72 /*PA13*/, FMU_SWCLK: 76 /*PA14*/,
  // LEDs, 5 V sense
  LED_R: 60 /*PD13*/, LED_G: 61 /*PD14*/, LED_B: 62 /*PD15*/, FMU_5V_SENSE: 15 /*PC0*/,
};
for (const [n, p] of Object.entries(mcu)) net(n, `U1.${p}`);

// Status LEDs (active low)
for (const [n, colour] of [["LED_R", "RED"], ["LED_G", "GREEN"], ["LED_B", "BLUE"]] as const) {
  const d = comp(next("D") === "D1" ? next("D") : `D${counters.get("D")}`, colour, FP.led, "Device", "LED");
  net(`${n}_A`, `${d}.2`);
  net(n, `${d}.1`);
  R("1k", "3V3", `${n}_A`);
}
R("10k", "5V", "FMU_5V_SENSE");
R("10k", "FMU_5V_SENSE", "GND");

// IMU1: ICM-20602 (SPI1)
group("imu1", "U2");
comp("U2", "ICM-20602", "Package_LGA:LGA-16_3x3mm_P0.5mm_LayoutBorder3x5y", "Sensor_Motion", "ICM-20602");
net("3V3_SENS", "U2.16", "U2.1");
net("GND", "U2.9", "U2.10", "U2.11", "U2.12", "U2.13", "U2.15", "U2.8"); // FSYNC grounded
net("IMU1_SCK", "U2.2");
net("IMU1_MOSI", "U2.3");
net("IMU1_MISO", "U2.4");
net("IMU1_CS", "U2.5");
net("IMU1_INT", "U2.6");
net("IMU1_REGOUT", "U2.14");
C("100n", "IMU1_REGOUT", "GND");
C("100n", "3V3_SENS", "GND");
C("2.2u", "3V3_SENS", "GND", FP.c0603);
R("10k", "IMU1_CS", "3V3_SENS");

// IMU2: BMI088 (SPI4)
group("imu2", "U3");
comp("U3", "BMI088", "Package_LGA:Bosch_LGA-16_4.5x3mm_P0.5mm_LayoutBorder7x1y_ClockwisePinNumbering", "Sensor_Motion", "BMI088");
net("3V3_SENS", "U3.3", "U3.11");
net("GND", "U3.2", "U3.4", "U3.6", "U3.7"); // PS low = SPI
net("IMU2_CS_ACC", "U3.14");
net("IMU2_CS_GYRO", "U3.5");
net("IMU2_SCK", "U3.8");
net("IMU2_MOSI", "U3.9");
// SDO1 (accel) and SDO2 (gyro) are tri-stated by their chip selects; join them through
// series resistors rather than output-to-output.
net("IMU2_SDO_ACC", "U3.15");
net("IMU2_SDO_GYRO", "U3.10");
R("22R", "IMU2_SDO_ACC", "IMU2_MISO");
R("22R", "IMU2_SDO_GYRO", "IMU2_MISO");
net("IMU2_INT_ACC", "U3.16");
net("IMU2_INT_GYRO", "U3.12");
C("100n", "3V3_SENS", "GND");
C("100n", "3V3_SENS", "GND");
R("10k", "IMU2_CS_ACC", "3V3_SENS");
R("10k", "IMU2_CS_GYRO", "3V3_SENS");

// Baro: MS5611 on I2C2 (PS high = I2C, CSB low -> 0x77)
group("baro", "U4");
comp("U4", "MS5611-01BA03", "Package_LGA:LGA-8_3x5mm_P1.25mm", "Sensor_Pressure", "MS5611-01BA");
net("3V3_SENS", "U4.1", "U4.2");
net("GND", "U4.3", "U4.4", "U4.5");
net("FMU_I2C2_SDA", "U4.7");
net("FMU_I2C2_SCL", "U4.8");
C("100n", "3V3_SENS", "GND");
R("2.2k", "FMU_I2C2_SCL", "3V3");
R("2.2k", "FMU_I2C2_SDA", "3V3");
R("2.2k", "FMU_I2C1_SCL", "3V3");
R("2.2k", "FMU_I2C1_SDA", "3V3");

// microSD (PX4 logging) on SDMMC1
group("sd", "J7");
comp("J7", "microSD DM3AT", "Connector_Card:microSD_HC_Hirose_DM3AT-SF-PEJM5", "Connector", "Micro_SD_Card_Det_Hirose_DM3AT");
net("SD_D2", "J7.1");
net("SD_D3", "J7.2");
net("SD_CMD", "J7.3");
net("3V3", "J7.4");
net("SD_CK", "J7.5");
net("GND", "J7.6", "J7.11", "J7.9");
net("SD_D0", "J7.7");
net("SD_D1", "J7.8");
C("4.7u", "3V3", "GND", FP.c0603);
for (const n of ["SD_D0", "SD_D1", "SD_D2", "SD_D3", "SD_CMD"]) R("47k", n, "3V3");

// CAN1
group("can", "U5");
comp("U5", "TCAN332D", "Package_SO:SOIC-8_3.9x4.9mm_P1.27mm", "Interface_CAN_LIN", "TCAN332");
net("CAN1_TX", "U5.1");
net("GND", "U5.2");
net("3V3", "U5.3");
net("CAN1_RX", "U5.4");
net("CAN1_L", "U5.6");
net("CAN1_H", "U5.7");
C("100n", "3V3", "GND");
R("120R", "CAN1_H", "CAN1_L", FP.r0603);
GH("J20", "CAN1", ["5V", "CAN1_H", "CAN1_L", "GND"]);
GH("J21", "CAN1", ["5V", "CAN1_H", "CAN1_L", "GND"]);

// FMU <-> SoM MAVLink / uXRCE-DDS UART, 3.3 V <-> 1.8 V
group("link", "U6");
comp("U6", "TXB0104PW", "Package_SO:TSSOP-14_4.4x5mm_P0.65mm", "Logic_LevelTranslator", "TXB0104PW");
net("SOM_1V8", "U6.1");
net("3V3", "U6.14");
net("GND", "U6.7");
net("LINK_OE", "U6.8");
R("10k", "LINK_OE", "SOM_1V8"); // translator is Hi-Z while the SoM is off
net("SOM_FMU_RX", "U6.2"); // SoM RX  <- FMU TX
net("SOM_FMU_TX", "U6.3"); // SoM TX  -> FMU RX
net("SOM_FMU_CTS", "U6.4"); // SoM CTS <- FMU RTS
net("SOM_FMU_RTS", "U6.5"); // SoM RTS -> FMU CTS
net("FMU_SOM_TX", "U6.13");
net("FMU_SOM_RX", "U6.12");
net("FMU_SOM_RTS", "U6.11");
net("FMU_SOM_CTS", "U6.10");
C("100n", "SOM_1V8", "GND");
C("100n", "3V3", "GND");

// Pixhawk-standard JST-GH connectors
group("fmu_io", "J28");
GH("J22", "GPS1", ["5V", "GPS_TX", "GPS_RX", "FMU_I2C1_SCL", "FMU_I2C1_SDA", "GND"]);
GH("J23", "TELEM1", ["5V", "TELEM1_TX", "TELEM1_RX", "TELEM1_CTS", "TELEM1_RTS", "GND"]);
GH("J24", "I2C1", ["5V", "FMU_I2C1_SCL", "FMU_I2C1_SDA", "GND"]);
GH("J25", "RC", ["5V", "RC_RX", "RC_TX", "GND"]);
GH("J26", "MOTORS 1-8", ["M1", "M2", "M3", "M4", "M5", "M6", "M7", "M8", "GND", "GND"]);
GH("J27", "FMU DEBUG", ["3V3", "FMU_DBG_TX", "FMU_DBG_RX", "FMU_SWDIO", "FMU_SWCLK", "GND"]);
GH("J28", "FMU USB", ["FMU_USB_VBUS", "FMU_USB_DM", "FMU_USB_DP", "GND"]);
GH("J29", "FAN 5V", ["5V", "GND"]);
R("5.1k", "FMU_USB_VBUS", "FMU_USB_VBUS_SENSE");
R("10k", "FMU_USB_VBUS_SENSE", "GND");

currentGroup = "";
// ───────────────────────── ERC intent: power flags and no-connects ─────────────────────────
// Rails fed through passives (inductor, bead, connector) have no power-output pin: flag them.
const flagged = ["VBAT", "GND", "5V", "3V3", "3V3_SENS", "3V3A", "SOM_1V8"];
flagged.forEach((n, i) => {
  const ref = `#FLG${String(i + 1).padStart(2, "0")}`;
  components.push({ ref, value: "PWR_FLAG", footprint: "", libSource: { lib: "power", part: "PWR_FLAG" } });
  net(n, `${ref}.1`);
});
// Deliberately unused pins. Only these parts get automatic no-connects, so a forgotten pin on
// anything else still fails ERC. design/symbol-pins.json comes from circuit_describe_part.
const NC_REFS = new Set(["U1", "J1", "J2", "J4", "J5", "J6", "J7", "U10", "U3", "U4", "U21", "U22"]);
const pinsFile = join(import.meta.dir, "symbol-pins.json");
const symbolPins: Record<string, { number: string; type: string }[]> = existsSync(pinsFile)
  ? JSON.parse(readFileSync(pinsFile, "utf8"))
  : {};
const used = new Set([...nets.values()].flatMap((nodes) => nodes.map((n) => `${n.ref}.${n.pin}`)));
const noConnects: { ref: string; pin: string }[] = [];
for (const c of components) {
  if (!NC_REFS.has(c.ref) || !c.libSource) continue;
  for (const pin of symbolPins[`${c.libSource.lib}:${c.libSource.part}`] ?? [])
    if (pin.type !== "PT_NC" && !used.has(`${c.ref}.${pin.number}`)) noConnects.push({ ref: c.ref, pin: pin.number });
}

// ───────────────────────── Output ─────────────────────────
const W = 90;
const H = 64;
const out = {
  netlist: {
    components,
    nets: [...nets].map(([name, nodes]) => ({ name, nodes })),
    noConnects,
    design: { source: "design/gen-netlist.ts", tool: "qcs6490-px4-carrier generator" },
  },
  board: {
    widthMm: W,
    heightMm: H,
    copperLayers: 6,
    rules: { clearanceMm: 0.1, trackWidthMm: 0.127, viaDiameterMm: 0.45, viaDrillMm: 0.2 },
    holes: [
      { x: 3.5, y: 3.5, diameterMm: 3.2 },
      { x: W - 3.5, y: 3.5, diameterMm: 3.2 },
      { x: 3.5, y: H - 3.5, diameterMm: 3.2 },
      { x: W - 3.5, y: H - 3.5, diameterMm: 3.2 },
    ],
  },
};
writeFileSync(
  join(import.meta.dir, "layout-groups.json"),
  JSON.stringify(
    {
      schema: 1,
      board: "board.kicad_pcb",
      groups: [...groups].map(([name, g]) => ({
        name,
        role: "core",
        refs: g.refs.sort(),
        anchor: g.anchor,
        why: "design/gen-netlist.ts: parts created for this block",
      })),
    },
    null,
    1,
  ),
);
const single = [...nets].filter(([, n]) => n.length < 2).map(([name]) => name);
writeFileSync(join(import.meta.dir, "..", "circuit.netlist.json"), JSON.stringify(out, null, 1));
console.log(`${components.length} components, ${nets.size} nets, ${noConnects.length} no-connects`);
if (single.length) console.log(`single-pin nets: ${single.join(", ")}`);
