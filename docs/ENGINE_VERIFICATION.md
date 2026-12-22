# Engine verification

Checked in December 2026 against web sources and photos. All 30 presets in `src/data/engines.ts` are covered.

- **Corrected** values are in table 1, **confirmed** ones in table 2.
- Anything no source settled is in table 3. Those values were left as they were.
- `src/sim/dyno.ts` needed no edit: it reads every figure from the presets.
- A forum or shop source is marked *(secondary)*.

## 1. Corrections

| Engine | Field | Old value | Verified value | Market / note | Source |
|---|---|---|---|---|---|
| Yamaha YZ250 | Gear ratios | 2.143 / 1.75 / 1.444 / 1.235 / 1.045 | 1.929 / 1.533 / 1.278 / 1.091 / 0.952 | Final 10.714 includes the primary drive (was 12.38) | [Yamaha manual](https://www.manualslib.com/manual/1072893/Yamaha-Yz250.html), [Yamaha US](https://yamahamotorsports.com/models/yz250/specs) |
| Yamaha R1 CP4 | Gear ratios | 2.533 / 2.063 / 1.762 / 1.522 / 1.364 / 1.269 | 2.6 / 2.176 / 1.842 / 1.579 / 1.381 / 1.25 | Primary 67/41, chain 41/16 | [Webike](https://thai.webike.net/news/en/?p=22414) *(secondary)* |
| Yamaha R1 CP4 | Peak torque | 113.3 Nm | 112.4 Nm @ 11,500 | 2015 model | [Motorcyclespecs](https://www.motorcyclespecs.co.za/model/yamaha/yamaha_r1%2015.htm) *(secondary)* |
| Toyota G16E-GTS | Boost | 1.6 bar | 1.4 bar | EU 257 hp tune | [Wikipedia](https://www.wikipedia.org/wiki/Toyota_G16E_engine), [Speedhunters](https://www.speedhunters.com/?p=499543) |
| Toyota 3S-GE BEAMS | Valve angle | 22.5° per side | 11.25° per side | 22.5° is the angle between the two valves | Wikipedia, Toyota S engine |
| Mazda 13B-REW | Boost, turbos | 0.7 bar, HT-15 | 0.76 bar, HT12 | 570 mmHg | [rx7.net.nz](https://www.rx7.net.nz/jpnspc.htm) *(secondary)* |
| Subaru EJ257 | Redline | 6,700 | 7,000 | USDM STI | [2004 STI spec sheet copy](https://oakos.com/wrx/2004stispecs.htm) *(secondary)* |
| Subaru EJ257 | Ignition (3D) | none shown | A coil on every plug | The brief listed plug wires; the STI has none | [Blingstrom](https://www.blingstrom.com/diy-project/2021/10/4/ej257-amp-ej255-spark-plug-replacement) *(secondary)* |
| Audi 2.5 TFSI | Numbering note | Cyl 1 at the timing end | Cyl 1 at the pulley end, chains at the gearbox end | | [Audi self-study programme](https://static.nhtsa.gov/odi/tsbs/2017/MC-10127901-9999.pdf) |
| Audi 2.5 TFSI | Colours | Black cover, red plenum | Red cover, black plenum | 8V RS3 | Photos, section 4 |
| Toyota 2JZ-GTE | Final drive | 3.265 | 3.133 | USDM V160 6-speed | mkivsupra.net topic 209844, 3swiki.org *(secondary)* |
| Nissan RB26DETT | Car, torque | R32–R34, 368 Nm | R32 (1989–1994), 353 Nm | 368 Nm is the R33, 392 Nm the R34 | Wikipedia, Nissan RB engine |
| Nissan RB26DETT | Cover colour | Red | Dark grey, silver plate | Stock R32 | Photos, section 4 |
| Cummins 6.7 HO | Gearbox | Aisin 6-speed, 3.73 | ZF 8-speed 4.89 / 3.123 / 2.033 / 1.639 / 1.254 / 1.0 / 0.84 / 0.639, 3.42 | 2025 on | [Diesel Hub](https://www.dieselhub.com/transmission/zf-powerline-8.html), [Ram](https://www.ramtrucks.com/towing/engine-performance/2027/heavy-duty-4x4-4x2.html) |
| Ferrari F136 FB | 2nd gear, final | 2.19, 4.44 | 2.18, 5.14 | 458 Italia | Wikipedia, Ferrari 458 |
| Ferrari F136 FB | Plenum colour | Black | Red crinkle | | Photos, section 4 |
| Bugatti W16 | Boost | 1.5 bar | 1.9 bar | Chiron 1,500 PS | [auto motor und sport](https://www.auto-motor-und-sport.de/fahrbericht/bugatti-chiron-2017-fahrbericht/technische-daten/) |
| Bugatti W16 | Injection | Port + direct | Port, 32 injectors | | [Bugatti](https://newsroom.bugatti.com/press-releases/bugatti-w16-engine-the-last-of-its-kind) |
| Bugatti W16 | Redline | 6,800 | 6,700 | Worked out: Pur Sport 6,900, stated as 200 higher | Same Bugatti newsroom |
| BMW S58 | Boost | 1.5 bar | 1.7 bar | 24.7 psi. Another shop says 18–20 psi | [BavMods](https://bavmods.com/blogs/news/bmw-s58-engine-engineering-upgrades-explained-cooling-system-twin-turbochargers-oil-supply-and-more) *(secondary, conflicting)* |
| Porsche Taycan | Winding | Hairpin | Hairpin front, I-pin rear | Turbo S | [Porsche](https://newsroom.porsche.com/pdf/e0ee5fd5-40fb-4d5e-bcfb-2969e2b83167) |
| Harley M8 114 | Plugs (3D) | 1 per cylinder | 2 per cylinder | Factory drawing | [H-D service information](https://serviceinfo.harley-davidson.com/sip/service/document/1915091651948082576?locale=en_US) |

## 2. Confirmed, no change

| Engine | Confirmed values | Market / note | Source |
|---|---|---|---|
| Honda GCV160 | 160 cc, 8.5:1, 4.4 hp, 9.4 Nm | | [Honda Engines](https://engines.honda.com/models/model-detail/gcv160) |
| Harley M8 114 | 94 hp @ 5,020, 155 Nm @ 3,250 | EU. The US rating is 161 Nm @ 3,000 | [Ultimate Specs](https://www.ultimatespecs.com/motorcycles-specs/harley-davidson/harley-davidson-softail-heritage-classic-114-2019) *(secondary)* |
| Honda K20C1 | 306 hp @ 6,500, 400 Nm @ 2,500–4,500, 9.8:1, ratios | FK2 | [Honda fact book](https://www.honda.co.jp/factbook/auto/CIVIC_TYPE_R/201510/P12.pdf) |
| Toyota 3S-GE BEAMS | 210 PS @ 7,600, 216 Nm @ 6,400, 11.5:1, 86 × 86 | Manual gearbox | [auto-data](https://auto-data.net/en/toyota-altezza-rs200-2.0-i-16v-210hp-46751) |
| Mazda 13B-REW | 9.0:1, 294 Nm @ 5,000, ratios, 4.100 | | [rx7.net.nz](https://www.rx7.net.nz/jpnspc.htm) *(secondary)* |
| Subaru EJ257 | 8.2:1, 300 hp @ 6,000, 407 Nm @ 4,000 | USDM | [Spec sheet copy](https://oakos.com/wrx/2004stispecs.htm) *(secondary)* |
| Audi 2.5 TFSI | 400 PS, 480 Nm, dual injection | | [Audi](https://www.audi-mediacenter.com/en/the-audi-tt-rs-2924/engine-2938) |
| Cummins 6.7 HO | 430 hp @ 2,800, 1,458 Nm @ 1,800, pushrod 24-valve | 2025 on. Glow plugs replaced the grid heater | [Cummins](https://investor.cummins.com/news/detail/664/cummins-launches-next-generation-6-7l-turbo-diesel-pickup) |
| Porsche 4.0 GT3 | 500 PS @ 8,250, 460 Nm @ 6,000, 13.3:1, 9,000 rpm | 991.2 | [Porsche](https://newsroom.porsche.com/en/press-kits/911-GT3/Powertrain-and-performance.html), [Rennlist](https://rennlist.com/forums/991-gt3-gt3rs-and-911r/993510-991-2-gt3-engine.html) |
| Nissan VR38DETT | 565 hp @ 6,800, 633 Nm @ 3,300–5,800 | US 2017 | [Nissan US](https://usa.nissannews.com/en-US/releases/us-2017-nissan-gt-r-press-kit) |
| Chevrolet LS3 | 430 hp @ 5,900, 575 Nm @ 4,600, 103.25 × 92, 10.7:1 | C6 | [GM Authority](https://gmauthority.com/blog/gm/gm-engines/ls3/), [Summit](https://help.summitracing.com/knowledgebase/article/HE-04874/en-us) |
| Ford Voodoo | 526 hp @ 7,500, 582 Nm @ 4,750, 94 × 93, 12.0:1, 8,250 rpm | | [Ford Authority](https://fordauthority.com/fmc/ford-motor-company-engines/ford-modular-family/ford-5-2l-engine-family/ford-5-2l-voodoo-engine/amp), [Muscle Car Club](https://musclecarclub.com/5-2-voodoo-engine-guide/) |
| Lamborghini V10 | 631 hp @ 8,000, 600 Nm @ 6,500, 12.7:1 | Firing order read from a [factory plaque](https://commons.wikimedia.org/wiki/File:2023_Lamborghini_Huracan_Sterrato_Engine_Firing_Order_Plaque.jpg) | [LamboCars](https://lambocars.com/lamborghini-huracan-evo-specs-performance/) |
| Ferrari F140 GA | 800 PS @ 8,500, 718 Nm @ 7,000, 13.6:1, 8,900 rpm, 350 bar | | [auto-data](https://www.auto-data.net/en/ferrari-812-superfast-6.5-v12-800hp-dct-29728), [BuildPriceOption](https://www.buildpriceoption.com/2019-ferrari-812-superfast/) |
| Bugatti W16 | 1,500 PS @ 6,700, 1,600 Nm @ 2,000–6,000, 9.0:1, firing order | Firing order from a Veyron article | [auto-data](https://www.auto-data.net/en/bugatti-chiron-8.0-w16-1500hp-awd-dsg-23587), [WhichCar](https://www.whichcar.com.au/?p=541933) |
| Tesla 3D7 | 194 kW @ 5,400, 340 Nm | | [Tesla manual](https://www.tesla.com/ownersmanual/2017_2023_model3/en_ae/GUID-E414862C-CFA1-4A0B-9548-BE21C32CAA58.html) |
| BMW i4 M50 | 400 kW (544 PS), 795 Nm | | [auto-data](https://www.auto-data.net/en/bmw-i4-g26-m50-83.9-kwh-544hp-xdrive-43563) |
| Porsche Taycan | 700 kW, 1,110 Nm, front about 8:1, rear about 15:1 and 8:1 | Turbo S | [Porsche](https://newsroom.porsche.com/en/press-kits/taycan/Der-Antrieb.html) |
| BMW S58 | Gear ratios, 350 bar injection | M3 Competition | [BMW media information](https://www.press.bmwgroup.com/france/article/attachment/T0442584FR/616603) |
| BMW S85 | 507 PS @ 7,750, 520 Nm @ 6,100, 92 × 75.2, 12.0:1, 8,250 rpm | The preset's 500 hp is the US rating | [BMW UK](https://www.press.bmwgroup.com/united-kingdom/article/attachment/T0013049EN_GB/29973) |
| Dodge Hellcat | 707 hp @ 6,000, 881 Nm, 9.5:1, 6,200 rpm, 11.6 psi | | [J.D. Power](https://www.jdpower.com/cars/2015/dodge/challenger/coupe-2d-srt-hellcat-v8-supercharged/specs) |
| Mazda R26B | 4 × 654 cc, 700 PS, 608 Nm @ 6,500, 3 plugs per rotor | Raced to about 8,500 rpm | [Mazda](https://www.mazda.com/en/experience/mspr/motorsports/lemans/r26b/), [Mulsanne's Corner](https://www.mulsannescorner.com/mazdar26b.html) |
| Cosworth DFV | 2,993 cc V8, flat-plane crank, mechanical injection | Late 11.0:1 version | [Wikipedia](https://en.wikipedia.org/wiki/Cosworth_DFV) |
| Porsche Type 912 | 580 PS @ 8,400, 510 Nm, 10.5:1, twin ignition | 4.5 litre | [Stuttcars](https://www.stuttcars.com/porsche-917-technical-details/) |

## 3. Not settled

| Engine | Open point |
|---|---|
| All | Connecting-rod lengths and tyre, drag and weight figures are mostly unsourced; the ones known to be from memory are marked `shortcut` in `engines.ts` |
| G16E | 7,200 rpm redline. One owner's log shows about 1.7 bar at peak |
| K20C1 | FK2 boost. Only FK8 figures (about 1.6 bar) were found |
| VR38DETT | Boost 1.05 bar. The redline 7,100 rests on one database |
| Porsche 4.0 | Engine code: sources give MA1.75, MA1.76 and MDG.G. The coil on every plug is general knowledge, not sourced |
| LS3 | 6,600 rpm redline |
| Voodoo, S85, DFV, F140 | Firing order: not found, or not named for this exact version |
| F136 | Firing order: one forum post disagrees with Wikipedia |
| Cummins | Boost. Sources give 30,000 and 32,000 psi rail pressure |
| Hellcat | Torque peak: 4,000 or 4,800 rpm. The 2.62 axle is unsourced |
| S58 | Boost, see table 1. The 3.154 final drive is unsourced |
| R26B | Sources give about 8,500 rpm in the race; the preset revs to 9,000 |
| i4 M50 | Gear ratios. Pole and slot counts are representative |
| Taycan | Drag coefficient (0.22 or 0.25) and the power split between axles |
| Type 912 | Valve sizes and gearing |

## 4. What the photos showed

"Badge" is what the 3D model now wears. Photos were looked at online; none are stored here. "Commons" means Wikimedia Commons.

| Engine | Photo source | Seen | 3D badge |
|---|---|---|---|
| Honda GCV160 | Honda Engines, dealers | HONDA cast on the head cover, GCV160 on the plastic shroud | HONDA. The shroud is not modelled |
| Yamaha YZ250 | mxlocker, Racer X | YAMAHA on the side cover, one black plug lead | None: side cover not modelled |
| Harley M8 114 | Henry Gage's Parts | Bar and shield on the timer cover, four leads from one coil box | Bar and shield |
| Toyota G16E-GTS | [Fensport cover](https://www.fensport.co.uk/products/used-engine-cover-gr-yaris-g16e-gts) | "turbo" above a red and white GR badge | Both |
| Yamaha R1 CP4 | Yamaha, MCNews | YAMAHA and CP4 on the side covers | None: side covers not modelled |
| Honda K20C1 | Commons "K20C1.jpg" | Red cover, silver HONDA on a dark inset | HONDA plate |
| Toyota 3S-GE | Commons "BEAMS 3S-GE Black Top.JPG" | Silver stripes, red BEAMS script, DUAL VVT-i | All three |
| Mazda 13B-REW | Commons, rx7parts.com | Only casting marks | None |
| Subaru EJ257 | Commons "Subaru EJ257 turbo.jpg" | Silver top-mount cooler, red manifold, no lettering | None |
| Audi 2.5 TFSI | 8V RS3 dealer and tuner photos | Four rings and TFSI on a framed plaque | Rings and TFSI plaque |
| Toyota 2JZ-GTE | Commons | TOYOTA along the cover | TOYOTA |
| Nissan RB26DETT | Autoblog, R32 | Plate: NISSAN, TWIN CAM 24VALVE. RB26 on the front cover | Both |
| Cummins 6.7 | OffroadXtreme, Cummins | C logo on a black ribbed cover | C logo |
| Porsche 4.0 | Elferspot, Bring a Trailer, Porsche | No lettering confirmed | None |
| Nissan VR38DETT | Commons | Round Nissan badge on the intake cover | None: that cover is not modelled |
| Chevrolet LS3 | Commons "GM LS3 Engine.jpg" | Red CORVETTE and LS3, orange leads | Both, both sides |
| Ferrari F136 | Commons, 458 Italia | Ferrari on both red plenum halves | Ferrari ×2 |
| Ford Voodoo | [Ford Muscle](https://www.fordmuscle.com/news/ebay-find-2016-shelby-gt350-5-2-liter-voodoo-engine/) | POWERED BY FORD in the cover colour, a separate FLAT PLANE 5.2 plate | POWERED BY FORD |
| Lamborghini V10 | Commons "Huracan V10.jpg" | Lamborghini script on both plenums | Script ×2 |
| Ferrari F140 GA | Commons, 812 Superfast | Ferrari on both plenums, V12 6.5 plate on the spine | Ferrari ×2. The spine is not modelled |
| Bugatti W16 | Commons "W16 Engine Bugatti Chiron" | W16 and 1600 plates with EB, BUGATTI strip | Both plates. The strip is not modelled |
| Tesla, BMW and Porsche electric | Calimotive, BMW, Porsche | Orange shielded cables, black coolant hoses, no logo | None |
| BMW S58 | Commons "S58 Engine.jpg" | BMW M Power with the M stripes | Both |
| BMW S85 | Commons "BMW S85B50 Engine.JPG" | M badge left, V10 badge right | Both |
| Dodge Hellcat | Commons, Challenger SRT Hellcat | SUPERCHARGED HEMI. Coils on the covers, not remote as the brief said | SUPERCHARGED HEMI |
| Mazda R26B | Commons "MAZDA R26B 01.jpg" | Three black leads per rotor, blue connectors | None |
| Cosworth DFV | Commons, National Motor Museum | FORD twice on each cover, orange-red distributor cap | FORD ×4 |
| Porsche Type 912 | Commons "Porsche 917 Engine" | Beige fan, two red distributor caps, red-orange leads | None |

Ferrari, Lamborghini and BEAMS lettering uses the closest system font, not the real artwork.

## 5. Photos still needed

Put them in `references/<engine-id>/`. Until then these parts follow the engine's general layout, not a photo.

| Folder | Wanted |
|---|---|
| `9a1` | 991.2 GT3 4.0 from above, or out of the car |
| `2jz` | 1993–1998 US cover, close up |
| `vr38` | Intake cover and hose routing from above |
| `s58`, `hellcat`, `w16` | Wiring loom and coolant hoses, close up |
| `m8114` | Air cleaner side: is there a "114"? |
| `i4m50` | The exact drive unit, both sides |
| `dfv`, `p912` | Rear of the engine: distributors, lead routing, fuel lines |

**True for every engine:** the exact path of small wires and hoses is simplified. They start and end at the right parts, but their bends are not traced from photos. Hoses to parts that are not on the stand, such as the radiator, end in a clamped plug. Oil-cooler lines and air-flow meters are not modelled.

## 6. Makers' logos in the menus

- **From `simple-icons`:** Audi, BMW, Bugatti, Chevrolet, Ferrari, Ford, Honda, Lamborghini, Mazda, Nissan, Porsche, Subaru, Tesla, Toyota, Yamaha.
- **Drawn for the app, not the real logos:** Harley-Davidson, Dodge, Cummins, Cosworth.
- **GMA:** no preset uses a GMA engine, so there is no badge.

## 7. The three engines that are not from a car or motorcycle

| Engine | Checked | Taken from the brief, or estimated |
|---|---|---|
| Rolls-Royce Trent XWB-84 / -97 | Take-off and continuous thrust, 100 % shaft speeds and limits, TGT limits, dry weight ([EASA TCDS E.111](https://www.easa.europa.eu/sites/default/files/dfu/EASA%20E111%20TCDS%20issue%2012_Trent%20XWB.pdf)); fan size, stages, bypass and pressure ratio ([Wikipedia](https://en.wikipedia.org/wiki/Rolls-Royce_Trent_XWB)) | Light-off at 25 %, igniters at 30 % and valve shut at 50 % N3 come from the brief; no public source confirms them. Idle speeds, the start time (shortened) and the inner proportions of the 3D model are estimates |
| Stihl MS 500i | 79.2 cc, 5.0 kW, idle 3,000 rpm, 7-tooth 3/8" sprocket ([Stihl manual](https://www.manualslib.com/manual/3235209/Stihl-Ms-500i.html?page=61)) | Bore × stroke 52 × 37.3 mm and rod length. The US manual allows 13,700 rpm at most, the brief says about 14,000 |
| O.S. Speed B2104 | Bore × stroke, 3.49 cc, power and rev range, T-2100 / TB03 pipe ([Red RC](https://www.redrc.net/2021/08/o-s-speed-b2104-buggy-engine/), [E1RC](https://e1rc.com/gb/motores/4960-motor-os-speed-b2104.html)) | Rod length, port timing. The tuned pipe is drawn about a third shorter than the real one |

**Starters:** every piston and rotary engine carries one generic geared starter, placed where that engine's castings and pipes leave room, not where the maker put it. The YZ250 really has a kick-starter only.
