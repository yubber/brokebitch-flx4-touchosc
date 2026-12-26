# brokebitch-flx4-touchosc
TouchOSC MK1 layout and mappings for MIXXX, mirroring original FLX4 functionality. I think. I don't have one idk

<img width="1144" height="805" alt="image" src="https://github.com/user-attachments/assets/e309e68e-a115-4b03-aeb6-4e0acc37067d" />

# Requirements
- MIXXX as your DJ software (computer)
- TouchOSC **MK1** app (tablet), ~5 USD
  - The current TouchOSC app should also be backwards compatible with this
- TouchOSC Bridge app (computer)

# Installation
.touchosc file goes on your tablet

.js and .xml files go to [MIXXX user mappings folder](https://manual.mixxx.org/2.6/en/chapters/controlling_mixxx#installing-a-mapping-from-the-forum)

[Load the mapping in MIXXX](https://manual.mixxx.org/2.6/en/chapters/controlling_mixxx#control-load-mapping)

Load the .touchosc layout on your tablet

Launch TouchOSC Bridge on your computer whenever you want to use this

# Implementation notes
- You can configure numerical values and jogwheel friction in the JS file
- Jogwheel scratches when Shift held
- Mic is automatically enabled if mic volume > 0
- CUE/LOOP CALL buttons treat hotcues 9+ as if they were memory cues
- FX dry/wet mix knob adjusts all 4 fx units. Light on if all units have same mix, else off and knob shows driest value.
- Pads
  - FX Pad 1: first 4 to FX 1-4, bottom 4 beatroll (1/8, 1/4, 1/2, 1 beat)
  - FX pad 2 does not work since MIXXX only has 4 FX units. Label is bait
  - Other pads follow FLX4 default config. [This is the manual I used](https://www.manualslib.com/manual/2914739/Pioneer-Ddj-Flx4.html)
- Mixer data is synced back to the mobile device every 200ms by default
