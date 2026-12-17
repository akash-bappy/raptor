# Hardware

What is on the Raptor, how it is wired, and where each sensor sits. The twin's vehicle model is built from the same CAD, so any change here has to be copied into `bisg_isaac` (see [Keeping the twin in sync](#keeping-the-twin-in-sync)).

Source of truth for the numbers below: `bisg_isaac/docs/hardware.md` and `bisg_isaac/docker/sim/assets/vehicles/raptor/raptor.yaml` (read 2026-12-06). Where a value is a placeholder it is marked.

## Parts list

| Part | Choice | Notes |
|---|---|---|
| Frame | 5" ducted cinewhoop, quad-X | Onshape document "RAPTOR Whoop", assembly "Setup". Duct inner radius 68.6 mm. Legs 14 cm |
| Flight controller | Pixracer (`px4_fmu-v4`, STM32F427, 2 MB flash) | PX4 **v1.17.0**. The `px4_fmu-v4_default` build uses 95.3 % of flash, so there is no room for extra modules |
| Companion computer | Jetson Orin NX (8 or 16 GB: **record which**) | JetPack 7.2, Ubuntu 24.04, CUDA 13. Record `cat /etc/nv_tegra_release` and `nvcc --version` here once checked |
| Camera | ZED Mini, USB 3.0 | 63 mm baseline, IMU at 200 Hz via the wrapper. SDK 5.4.1, wrapper v5.6.0 |
| Down rangefinder | Lightware LW20/C | 5 cm to 100 m. Feeds PX4 as `distance_sensor` |
| Optical flow | Holybro PMW3901 | On the Pixracer SPI. The twin models it as valid from 8 cm to 5 m; confirm on the real part |
| Barometer, magnetometer, IMU | On the Pixracer | |
| GPS | none fitted | The default mission mode is GPS-denied |
| Motors, props, ESCs | **not recorded** | Motor mass placeholder 35 g each in the CAD |
| Battery | **not recorded** | Battery, FC, ESCs and wiring are modelled as one 340 g placeholder |
| Telemetry | WiFi on the Jetson. Optional 900 MHz or 433 MHz radio to QGC for safety | |
| RC | any PX4-supported RC for manual override | A kill switch is mandatory |
| Gimbal payload | none | The CAD has a SIYI A8 mount (`CameraMainMount`) but it is hidden, not fitted |

## Wiring

```
Pixracer TELEM2 (UART, 3.3 V TTL) ──── Orin NX UART  (40-pin header UART1 → /dev/ttyTHS1; TX↔RX crossed, common GND)
                                       or a USB-TTL adapter → /dev/ttyUSB0 (simpler, a little more latency)
ZED Mini (USB 3.0, Type-C)        ──── Orin NX USB 3 port (use a powered hub if the port browns out under load)
LW20/C                            ──── Pixracer (rangefinder port; record the port and the PX4 parameters used)
PMW3901                           ──── Pixracer SPI
Pixracer USB                      ──── bench only (QGC on a laptop)
```

- Add a udev rule so the FC always appears as `/dev/px4`, and give the container user `dialout`.
- MAVLink runs at 921600 on TELEM2 (`SER_TEL2_BAUD`, `MAV_1_CONFIG` = TELEM2, `MAV_1_MODE` = Onboard).
- `MAV_SYS_ID` = the drone number (1 for the first drone). It must match the `/drone_1` namespace and MAVROS `tgt_system`.

## Sensor mounts

Positions are metres from the **centre of mass**, in the body FLU frame (x forward, y left, z up). They come from the CAD (Onshape "Setup", read 2026-11-21). **The CoM itself is a placeholder until the drone is weighed**, so every number in this table moves when it does.

| Sensor | x | y | z | Where it is |
|---|---|---|---|---|
| ZED Mini (`zed_camera_link`, bottom of the body) | +0.1246 | +0.0061 | −0.0270 | Under the front of the frame |
| LW20/C (bottom face) | −0.1067 | −0.0017 | −0.0286 | Under the frame, facing down |
| PMW3901 (lens) | −0.0714 | −0.0016 | −0.0103 | Under the frame, facing down, about 12.6 cm above the floor when landed |

These must match, in `bisg_isaac`:

- `raptor.yaml` (`sensors:` and `vehicles[0].sensors`)
- `docker/zed/zed.yaml` (`positional_tracking.initial_base_pose`)
- `docker/sim/px4/raptor.params` (`EKF2_EV_POS_*`, `EKF2_RNG_POS_*`, `EKF2_OF_POS_*`, `EKF2_MIN_RNG`)

The mount of the **real** camera has not been re-measured on the built drone. The ZED must sit ahead of the frame with the props outside its roughly 90° horizontal field of view.

## Measurements still to take

These are what the twin currently guesses. Record each one here when it is done, with the date and method.

| Measurement | Used for | Current value |
|---|---|---|
| All-up mass with battery, Jetson and ZED Mini | Sim mass, hover thrust | about 0.8 kg (placeholder) |
| Centre of mass position | `CA_ROTOR*`, every lever arm above | placeholder, 1 cm ahead of the motor centre |
| Motor positions and rotation directions | Control allocation (`CA_ROTOR*`) | from the CAD duct holes |
| Thrust vs throttle for one motor and prop, at the flight battery voltage | Sim thrust curve (currently Pegasus' Iris curve) | not measured |
| Inertia (bifilar pendulum or CAD) | Sim rate-loop gains | CAD box estimate |
| Thrust-plane height | Sim physics | −0.05 m (placeholder) |
| LW20 reading with the drone on the ground, plus `EKF2_RNG_POS_Z` | `EKF2_MIN_RNG` | 0.136 m (twin value) |
| ZED Mini factory calibration `K` (HD720) | Compare against the sim's `fx` = 529.8 px | not recorded |
| Baro noise near the floor (prop wash) | `EKF2_BARO_NOISE` | not measured |

## Keeping the twin in sync

1. Change the CAD in Onshape and run `./bisg raptor sync` in `bisg_isaac`. It re-exports the STEP file and rebuilds the USD.
2. Mass, CoM and mounts do **not** follow the CAD automatically. Edit `raptor.yaml` by hand.
3. Re-run `build_raptor.py` and copy `motors_body_xy` into `CA_ROTOR*` in `raptor.params`.
4. Copy the camera mount into `zed.yaml`.
5. Update the tables in this file.
6. Rebuild the website model with `tools/export_site_model.py --bisg <path to bisg_isaac> --vendor site/model/components <folder with LW20_housing.step and ZED_M.usdc>`, then check the part groups in `site/viewer.js` still match the part names. `--vendor` swaps the ZED Mini, SIYI mount and LW20/C for detailed component models and adds the Pixracer Pro and Herelink air unit, which the Onshape assembly lacks; the script's docstring lists the files and where the LW20/C one comes from.
