# 贴纸分档命中统计（P2-36② · v3.51 评估）

> 离线脚本：`scripts/build/sticker-hit-stats.mjs`（只读 level.js / mdPlan.js / icons/index.json + 磁盘 webp 字节，不联网）。样本 250 关（拍数 52 / 120 / 312，跳过 0 关），贴纸总条数 15337。

## 1. 每关 distinct 文件数分布

- 最小 16 / 中位 16 / 均值 21.1 / 最大 32。

## 2. 首帧可见集合 × core-8 覆盖

- 首帧贴纸总数 1580（均值 6.32 张/关）；落候选 core-8 828、漏出 core 752。
- **core 覆盖率 52.4%**；单张贴纸漏 core 概率 47.6%；248/250 关首帧出现 core 外贴纸（99.2%）。

## 3. 字节口径

- 整包总字节 11285412，core-8 合计 5668870（占整包 50.2%，整包字节收益 49.8%）；单张均值 35266.9B。
- 诊断：首帧可见贴纸总字节 55801344（250 关累加），其中落在 core 的 29402610（首帧 core 字节覆盖 52.7%）。


## 4. 分主题榜单（top8 / bottom8 命中次数）

### music（pack 495920B / core 243936B / rare 251984B）
- top8：music/walkman.webp(419)、music/cassette.webp(414)、music/piano.webp(413)、music/violin.webp(413)、music/mic.webp(412)、music/snare.webp(412)、music/speaker.webp(411)、music/sax.webp(409)
- bottom8：music/trumpet.webp(408)、music/headphones.webp(406)、music/radio.webp(405)、music/score.webp(405)、music/vinyl.webp(404)、music/guitar.webp(401)、music/ukulele.webp(400)、music/note.webp(399)

### stage（pack 551830B / core 269044B / rare 282786B）
- top8：stage/spotlight.webp(34)、stage/starglasses.webp(33)、stage/amp.webp(32)、stage/crown.webp(32)、stage/lightstick.webp(31)、stage/ticket.webp(30)、stage/confetti.webp(29)、stage/turntable.webp(29)
- bottom8：stage/synth.webp(28)、stage/bass.webp(27)、stage/drumkit.webp(27)、stage/standmic.webp(27)、stage/eguitar.webp(26)、stage/megaphone.webp(26)、stage/trophy.webp(26)、stage/discoball.webp(25)

### love（pack 464678B / core 233732B / rare 230946B）
- top8：love/fingerheart.webp(30)、love/gift.webp(29)、love/heartballoon.webp(29)、love/twohearts.webp(29)、love/bouquet.webp(27)、love/chocolate.webp(27)、love/loveletter.webp(27)、love/swans.webp(26)
- bottom8：love/arrowheart.webp(25)、love/couplecups.webp(25)、love/ring.webp(25)、love/teddy.webp(25)、love/heart.webp(24)、love/heartlock.webp(24)、love/kiss.webp(23)、love/rose.webp(23)

### heartbreak（pack 460514B / core 230136B / rare 230378B）
- top8：heartbreak/paperball.webp(35)、heartbreak/brokenheart.webp(32)、heartbreak/candle.webp(32)、heartbreak/cutkite.webp(32)、heartbreak/emptybottle.webp(32)、heartbreak/bench.webp(31)、heartbreak/bandageheart.webp(30)、heartbreak/sadcloud.webp(30)
- bottom8：heartbreak/tear.webp(30)、heartbreak/wiltedrose.webp(30)、heartbreak/tissue.webp(29)、heartbreak/silentphone.webp(28)、heartbreak/wineglass.webp(28)、heartbreak/cryface.webp(27)、heartbreak/tornphoto.webp(27)、heartbreak/wavebye.webp(26)

### rain（pack 574436B / core 295624B / rare 278812B）
- top8：rain/wind.webp(32)、rain/holdhands.webp(30)、rain/rainwindow.webp(30)、rain/paperboat.webp(29)、rain/rainboots.webp(29)、rain/snail.webp(29)、rain/frog.webp(28)、rain/raincloud.webp(28)
- bottom8：rain/raindrops.webp(28)、rain/teru.webp(28)、rain/umbrella.webp(28)、rain/hydrangea.webp(27)、rain/puddle.webp(27)、rain/raincoat.webp(27)、rain/lightning.webp(25)、rain/wetleaf.webp(25)

### sunny（pack 479020B / core 229078B / rare 249942B）
- top8：sunny/bird.webp(33)、sunny/dandelion.webp(32)、sunny/balloon.webp(31)、sunny/sunglasses.webp(31)、sunny/yellowflower.webp(31)、sunny/house.webp(30)、sunny/strawhat.webp(30)、sunny/sunflower.webp(30)
- bottom8：sunny/butterfly.webp(29)、sunny/cloud.webp(29)、sunny/sun.webp(29)、sunny/bicycle.webp(28)、sunny/kite.webp(26)、sunny/picnic.webp(26)、sunny/rainbow.webp(26)、sunny/clover.webp(23)

### night（pack 523166B / core 262398B / rare 260768B）
- top8：night/meteor.webp(27)、night/nightwindow.webp(27)、night/fullmoon.webp(26)、night/pillow.webp(26)、night/skyline.webp(26)、night/streetlamp.webp(26)、night/campfire.webp(25)、night/sheep.webp(25)
- bottom8：night/sleepmoon.webp(25)、night/fireflyjar.webp(24)、night/lamp.webp(24)、night/moon.webp(23)、night/owl.webp(23)、night/star.webp(23)、night/stars.webp(23)、night/telescope.webp(23)

### sea（pack 516390B / core 253494B / rare 262896B）
- top8：sea/sailboat.webp(34)、sea/seagull.webp(34)、sea/swimring.webp(33)、sea/bottle.webp(31)、sea/parasol.webp(31)、sea/watermelon.webp(31)、sea/lighthouse.webp(30)、sea/starfish.webp(30)
- bottom8：sea/whale.webp(30)、sea/flipflops.webp(29)、sea/palm.webp(29)、sea/sandcastle.webp(29)、sea/shell.webp(29)、sea/wave.webp(29)、sea/crab.webp(28)、sea/icepop.webp(27)

### winter（pack 618398B / core 305644B / rare 312754B）
- top8：winter/cocoa.webp(32)、winter/gingerbread.webp(32)、winter/igloo.webp(32)、winter/penguin.webp(32)、winter/snowflake.webp(32)、winter/fireplace.webp(31)、winter/reindeer.webp(31)、winter/beanie.webp(30)
- bottom8：winter/sled.webp(30)、winter/mittens.webp(29)、winter/skates.webp(29)、winter/snowglobe.webp(29)、winter/snowman.webp(28)、winter/xmastree.webp(28)、winter/pinecone.webp(27)、winter/scarf.webp(27)

### autumn（pack 599034B / core 302198B / rare 296836B）
- top8：autumn/chestnut.webp(35)、autumn/pumpkin.webp(33)、autumn/squirrel.webp(33)、autumn/ginkgo.webp(32)、autumn/maple.webp(32)、autumn/reed.webp(32)、autumn/sweater.webp(31)、autumn/corn.webp(30)
- bottom8：autumn/goose.webp(29)、autumn/hottea.webp(29)、autumn/leafpile.webp(29)、autumn/persimmon.webp(29)、autumn/mushroom.webp(28)、autumn/wheat.webp(28)、autumn/acorn.webp(27)、autumn/scarecrow.webp(26)

### spring（pack 605414B / core 295006B / rare 310408B）
- top8：spring/wateringcan.webp(36)、spring/bee.webp(34)、spring/hill.webp(34)、spring/flowerpot.webp(33)、spring/daisy.webp(32)、spring/peachbranch.webp(32)、spring/sakura.webp(32)、spring/sprout.webp(32)
- bottom8：spring/caterpillar.webp(31)、spring/ladybug.webp(31)、spring/petals.webp(31)、spring/nest.webp(30)、spring/tulip.webp(30)、spring/willow.webp(29)、spring/swallow.webp(27)、spring/wreath.webp(27)

### campus（pack 548322B / core 285072B / rare 263250B）
- top8：campus/notebook.webp(32)、campus/papercrane.webp(31)、campus/uniform.webp(29)、campus/alarm.webp(28)、campus/backpack.webp(28)、campus/bus.webp(28)、campus/sneakers.webp(28)、campus/basketball.webp(27)
- bottom8：campus/globe.webp(27)、campus/schoolbell.webp(27)、campus/pencil.webp(26)、campus/blackboard.webp(25)、campus/desk.webp(25)、campus/gradcap.webp(25)、campus/paperplane.webp(25)、campus/book.webp(23)

### city（pack 587188B / core 287832B / rare 299356B）
- top8：city/crosswalk.webp(28)、city/busstop.webp(27)、city/phone.webp(27)、city/scooter.webp(27)、city/subway.webp(27)、city/briefcase.webp(26)、city/takeaway.webp(26)、city/bridge.webp(25)
- bottom8：city/store.webp(25)、city/taxi.webp(25)、city/laptop.webp(23)、city/tower.webp(23)、city/trafficlight.webp(23)、city/ferriswheel.webp(22)、city/neon.webp(22)、city/vending.webp(22)

### travel（pack 570148B / core 283916B / rare 286232B）
- top8：travel/car.webp(33)、travel/binoculars.webp(32)、travel/map.webp(32)、travel/mountain.webp(31)、travel/passport.webp(31)、travel/windmill.webp(30)、travel/airplane.webp(29)、travel/camera.webp(29)
- bottom8：travel/signpost.webp(29)、travel/hikerpack.webp(28)、travel/postcard.webp(28)、travel/suitcase.webp(28)、travel/train.webp(28)、travel/tent.webp(27)、travel/compass.webp(26)、travel/boots.webp(24)

### home（pack 684024B / core 345794B / rare 338230B）
- top8：home/well.webp(34)、home/clock.webp(33)、home/ricebowl.webp(33)、home/oldtree.webp(32)、home/photoframe.webp(32)、home/telephone.webp(32)、home/redlantern.webp(31)、home/rockingchair.webp(31)
- bottom8：home/roofcat.webp(31)、home/dumplings.webp(30)、home/fan.webp(30)、home/kettle.webp(30)、home/yarn.webp(30)、home/oldhouse.webp(29)、home/letter.webp(28)、home/oldbike.webp(27)

### guofeng（pack 644580B / core 344132B / rare 300448B）
- top8：guofeng/pipa.webp(38)、guofeng/pavilion.webp(36)、guofeng/crane.webp(35)、guofeng/foldfan.webp(35)、guofeng/koi.webp(35)、guofeng/lotus.webp(35)、guofeng/plum.webp(34)、guofeng/flute.webp(33)
- bottom8：guofeng/jade.webp(33)、guofeng/lantern.webp(33)、guofeng/paperumbrella.webp(33)、guofeng/bamboo.webp(32)、guofeng/brush.webp(32)、guofeng/guzheng.webp(32)、guofeng/winejar.webp(31)、guofeng/sword.webp(28)

### dream（pack 619964B / core 330610B / rare 289354B）
- top8：dream/goldkey.webp(30)、dream/cloudcastle.webp(29)、dream/crystalball.webp(29)、dream/rocket.webp(29)、dream/astronaut.webp(28)、dream/earth.webp(28)、dream/ufo.webp(28)、dream/unicorn.webp(28)
- bottom8：dream/wand.webp(28)、dream/wings.webp(28)、dream/dreamcatcher.webp(27)、dream/bulb.webp(26)、dream/comet.webp(26)、dream/satellite.webp(26)、dream/wishbottle.webp(25)、dream/saturn.webp(24)

### animals（pack 548174B / core 271504B / rare 276670B）
- top8：animals/chick.webp(34)、animals/turtle.webp(32)、animals/dog.webp(31)、animals/bear.webp(30)、animals/cat.webp(30)、animals/deer.webp(30)、animals/duck.webp(30)、animals/goldfish.webp(30)
- bottom8：animals/hedgehog.webp(29)、animals/rabbit.webp(29)、animals/fox.webp(27)、animals/hamster.webp(27)、animals/koala.webp(27)、animals/lamb.webp(27)、animals/pig.webp(27)、animals/panda.webp(23)

### toys（pack 620880B / core 322036B / rare 298844B）
- top8：toys/top.webp(31)、toys/rockinghorse.webp(30)、toys/musicbox.webp(29)、toys/pinwheel.webp(29)、toys/blocks.webp(28)、toys/marbles.webp(28)、toys/bubbles.webp(27)、toys/jumprope.webp(27)
- bottom8：toys/robot.webp(27)、toys/shuttlecock.webp(27)、toys/rubberduck.webp(26)、toys/rubik.webp(26)、toys/slide.webp(26)、toys/toytrain.webp(26)、toys/yoyo.webp(26)、toys/swing.webp(25)

### food（pack 573332B / core 277684B / rare 295648B）
- top8：food/bao.webp(36)、food/fries.webp(36)、food/milktea.webp(36)、food/burger.webp(35)、food/icecream.webp(34)、food/sushi.webp(34)、food/cookie.webp(33)、food/macaron.webp(33)
- bottom8：food/strawberry.webp(33)、food/hotpot.webp(32)、food/tanghulu.webp(32)、food/coffee.webp(31)、food/lollipop.webp(31)、food/cake.webp(30)、food/donut.webp(30)、food/noodles.webp(29)

## 5. 结论

**判定：❌ 评估否决**

- 判据一（首帧 100% 落 core）：不满足。
- 判据二（整包字节收益 ≥20%，core/pack ≤ 0.80）：满足。
- 首帧随机取样下固定 core-8 无法 100% 覆盖首帧（或整包字节收益不足 20%），评估否决，不改 public/、不升 CACHE_VERSION。

## 6. 解读（为什么否决）

- **主题内频次几乎平直，没有稳定高频子集**：多数主题 top8 与 bottom8 命中次数接近（如 music 419 vs 399、night 27 vs 23、love 30 vs 23），按频次选 core 没有稳定判别力。
- **单主题关卡会用满 16 张**：distinct 中位 16、最大 32（双主题），与 level.js「set 内随机不重复、用满 16 张才重开」的取样一致；首帧 6.32 张是从 16 张里均匀随机抽，固定 core-8 的期望覆盖率就是约一半，实测 52.4%。
- **跨主题偏斜对运行期字节无帮助**：关卡只 fetch 本关用到的 1–3 个主题，未用主题的包根本不下；唯一杠杆是主题内 8/8，而它过不了判据一。
- **三条退路都不成立**：① 只下 core → 首帧约 48% 概率缺贴；② 首帧等 rare → 退回 v3.50 要消灭的全量阻塞；③ rare 按图懒取 → 回到 v3.49 的逐张小请求。
- 下一步转 **③ 字体第三片**（452KB 手写体仍是第二大项，需中文频次表），贴纸总量暂不拆档。
