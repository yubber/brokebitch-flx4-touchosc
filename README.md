# brokebitch-flx4-touchosc
TouchOSC MK1 layout and mappings for MIXXX, mirroring original FLX4 functionality. I think. I don't have one idk

<img width="1022" height="766" alt="image" src="https://github.com/user-attachments/assets/6219ce43-5b65-4e01-8a64-4754c35c999a" />


# Installation
.touchosc file goes on your device

.js and .xml files go to MIXXX user mappings folder

# Implementation notes
- You can configure numerical values and jogwheel friction in the JS file
- Jogwheel scratches when Shift held
- Mic push to talk is automatically enabled if mic volume > 0
- CUE/LOOP CALL buttons treat hotcues 9+ as if they were memory cues
- Pads
  - FX Pad 1: first 4 to FX 1-4, bottom 4 beatroll (1/8, 1/4, 1/2, 1 beat)
  - FX pad 2 does not work since MIXXX only has 4 FX units
  - Other pads follow FLX4 default config
- Mixer data is synced back to the mobile device every 200ms by default
- Page 2 WIP
