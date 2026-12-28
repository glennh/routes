#!/usr/bin/env node
/*
 * Builds fife-coastal-path/stages.geojson: one LineString per walking day,
 * sliced from the signed Fife Coastal Path geometry on Waymarked Trails / OSM.
 *
 * Recorded walks take precedence: if an actual GPS track for a day is present
 * in fife-coastal-path/actual/ as day-NN-*.gpx, that day's geometry and GPX
 * come from the recorded track instead of the planned line.
 *
 * Stage names, mileages and notes are read from the itinerary Markdown so the
 * table stays the single source of truth. Run from anywhere:
 *
 *   node tools/build-stage-maps.mjs
 */

import { readFile, writeFile, mkdir, readdir, unlink } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ITINERARY = path.join(ROOT, "fife-coastal-path", "itinerary.md");
const OUT = path.join(ROOT, "fife-coastal-path", "stages.geojson");
const GPX_DIR = path.join(ROOT, "fife-coastal-path", "gpx");
const ACTUAL_DIR = path.join(ROOT, "fife-coastal-path", "actual");
const SITE = "https://glennh.github.io/routes";
const ROUTE_URL = "https://hiking.waymarkedtrails.org/api/v1/details/relation/10841122";
const SIMPLIFY_METRES = 6;

// Stage endpoints. Kingsbarns is the beach (the day's parking point), and
// Newburgh is the signed end of the path at Mugdrum Park.
const WAYPOINTS = {
  Kincardine: [-3.7214, 56.0661],
  Charlestown: [-3.4936, 56.0354],
  Inverkeithing: [-3.3956, 56.0346],
  Burntisland: [-3.2338, 56.0575],
  Kirkcaldy: [-3.1610, 56.1119],
  Leven: [-2.9975, 56.1948],
  Elie: [-2.8266, 56.1902],
  Crail: [-2.6267, 56.2607],
  Kingsbarns: [-2.6454, 56.3044],
  "St Andrews": [-2.8015, 56.3444],
  Leuchars: [-2.8921, 56.3753],
  Tayport: [-2.8807, 56.4491],
  Balmerino: [-3.0413, 56.4099],
  Newburgh: [-3.2491, 56.3494],
  "Ferrytoll Park & Ride": [-3.40634, 56.0227],
};

// Alternate walking route that replaces a stage with a route to an
// alternative endpoint. Day 2a is the Google Maps walking route from The Inn
// at Charlestown to Ferrytoll Park & Ride via Hilton Rd (captured 28 Dec 2026).
const ALT_ROUTES = {
  "Ferrytoll Park & Ride": {
    from: "Charlestown",
    points: [
      [-3.5017253, 56.0364966],
      [-3.5016354, 56.0365663],
      [-3.5015217, 56.0366035],
      [-3.5013312, 56.0366447],
      [-3.5013304, 56.0366232],
      [-3.5013041, 56.0365771],
      [-3.5012422, 56.0364685],
      [-3.5012192, 56.0364484],
      [-3.5010503, 56.0362999],
      [-3.5008089, 56.036175],
      [-3.500778, 56.036159],
      [-3.5007493, 56.0361499],
      [-3.500566, 56.0360916],
      [-3.5005415, 56.0360868],
      [-3.5004612, 56.036071],
      [-3.5003154, 56.0360423],
      [-3.499992, 56.0360164],
      [-3.4998299, 56.0360097],
      [-3.499223, 56.0359844],
      [-3.499049, 56.0359813],
      [-3.4985128, 56.0359716],
      [-3.4984323, 56.0359702],
      [-3.4983018, 56.0359678],
      [-3.4982223, 56.0359669],
      [-3.4977886, 56.035962],
      [-3.4977114, 56.0359611],
      [-3.4974205, 56.0359599],
      [-3.497289, 56.0359593],
      [-3.4970986, 56.0359573],
      [-3.4969579, 56.0359559],
      [-3.4967809, 56.0359342],
      [-3.4966469, 56.0359178],
      [-3.496469, 56.0358899],
      [-3.4963111, 56.0358651],
      [-3.4961591, 56.0358411],
      [-3.4958494, 56.0357921],
      [-3.4955396, 56.035743],
      [-3.4953828, 56.0357182],
      [-3.4952358, 56.0356844],
      [-3.4949381, 56.0356159],
      [-3.4949016, 56.0356075],
      [-3.4946494, 56.0355401],
      [-3.4943541, 56.0354685],
      [-3.4942341, 56.0354394],
      [-3.493867, 56.0353755],
      [-3.4937442, 56.0353542],
      [-3.4936903, 56.0353448],
      [-3.4935582, 56.0353248],
      [-3.493434, 56.035306],
      [-3.492608, 56.0351811],
      [-3.4918831, 56.0350653],
      [-3.4916972, 56.0350356],
      [-3.4915736, 56.0350159],
      [-3.491264, 56.0349665],
      [-3.4911516, 56.0349485],
      [-3.4910578, 56.0349399],
      [-3.4905777, 56.0348961],
      [-3.4905015, 56.0348907],
      [-3.4901821, 56.0348679],
      [-3.4901521, 56.0348658],
      [-3.4898611, 56.0348544],
      [-3.4892803, 56.0348315],
      [-3.4892188, 56.0348292],
      [-3.4885764, 56.034805],
      [-3.4885146, 56.0348027],
      [-3.4884386, 56.0347998],
      [-3.4882552, 56.0347929],
      [-3.4881934, 56.0347906],
      [-3.487934, 56.0347808],
      [-3.4878722, 56.0347785],
      [-3.4877962, 56.0347756],
      [-3.4877158, 56.0347726],
      [-3.487678, 56.0347712],
      [-3.4876354, 56.0347696],
      [-3.487551, 56.0347665],
      [-3.4872915, 56.034757],
      [-3.4866937, 56.0347351],
      [-3.486562, 56.0347255],
      [-3.4863526, 56.0347102],
      [-3.4863301, 56.0347086],
      [-3.4862944, 56.034706],
      [-3.4860536, 56.0346545],
      [-3.4856997, 56.0345623],
      [-3.4856144, 56.0345413],
      [-3.4848088, 56.0343461],
      [-3.4845027, 56.0342719],
      [-3.4839964, 56.0341852],
      [-3.4838971, 56.0341708],
      [-3.4838409, 56.0341626],
      [-3.4835856, 56.0341254],
      [-3.4831589, 56.0340633],
      [-3.4823985, 56.0339497],
      [-3.4821486, 56.033922],
      [-3.4820475, 56.0339108],
      [-3.4818502, 56.0337501],
      [-3.4817415, 56.0336617],
      [-3.4812694, 56.0332509],
      [-3.481097, 56.0330751],
      [-3.4810957, 56.0330736],
      [-3.4810216, 56.0329904],
      [-3.4809613, 56.0329103],
      [-3.4806836, 56.0326882],
      [-3.4806136, 56.0326176],
      [-3.4805129, 56.0325161],
      [-3.4804449, 56.0324648],
      [-3.4803104, 56.0323633],
      [-3.480236, 56.0323296],
      [-3.4801086, 56.032272],
      [-3.4799905, 56.0322133],
      [-3.479909, 56.0321729],
      [-3.4797746, 56.0321354],
      [-3.4797296, 56.0321238],
      [-3.4797165, 56.0321245],
      [-3.4796955, 56.0321257],
      [-3.4796731, 56.0321424],
      [-3.4796507, 56.0321649],
      [-3.4796174, 56.032175],
      [-3.4795788, 56.0321662],
      [-3.4794756, 56.0321231],
      [-3.4794683, 56.0321202],
      [-3.4792064, 56.0320156],
      [-3.4791924, 56.03201],
      [-3.4791216, 56.0319814],
      [-3.4790734, 56.0319918],
      [-3.4788385, 56.0322322],
      [-3.4785281, 56.0321101],
      [-3.4784784, 56.0320906],
      [-3.4780396, 56.0319179],
      [-3.4777644, 56.0317568],
      [-3.4775484, 56.0316348],
      [-3.4774923, 56.0316624],
      [-3.4774614, 56.0316745],
      [-3.4774352, 56.0316847],
      [-3.4773965, 56.0316955],
      [-3.4773432, 56.0317061],
      [-3.477298, 56.0317115],
      [-3.477156, 56.0317245],
      [-3.477068, 56.0317326],
      [-3.4770276, 56.0317351],
      [-3.4769966, 56.0317358],
      [-3.4768736, 56.0317337],
      [-3.4768379, 56.0317265],
      [-3.4766868, 56.0316929],
      [-3.4765597, 56.03164],
      [-3.4764962, 56.0316587],
      [-3.4764326, 56.0316705],
      [-3.4763401, 56.0316754],
      [-3.4763034, 56.0316743],
      [-3.4762757, 56.0316694],
      [-3.4762453, 56.0316582],
      [-3.4761475, 56.031599],
      [-3.4760244, 56.0315246],
      [-3.4759156, 56.0314749],
      [-3.4758936, 56.0314649],
      [-3.4756591, 56.0313578],
      [-3.4755252, 56.0313009],
      [-3.475476, 56.0312819],
      [-3.4754337, 56.0312636],
      [-3.4753866, 56.0312433],
      [-3.4753236, 56.031247],
      [-3.4752145, 56.0312564],
      [-3.4751234, 56.0312734],
      [-3.475005, 56.031298],
      [-3.4749193, 56.0313137],
      [-3.474867, 56.0313259],
      [-3.4748227, 56.0313363],
      [-3.4747049, 56.0313538],
      [-3.4745603, 56.0313654],
      [-3.4744452, 56.0313633],
      [-3.4742925, 56.0313558],
      [-3.4741111, 56.0313362],
      [-3.4738942, 56.0312993],
      [-3.4736179, 56.031247],
      [-3.4735983, 56.0312433],
      [-3.473449, 56.0312064],
      [-3.4733087, 56.0311683],
      [-3.473025, 56.0310744],
      [-3.4727823, 56.0309796],
      [-3.4727727, 56.0309758],
      [-3.4726314, 56.0309185],
      [-3.4723769, 56.0308199],
      [-3.4722124, 56.0307478],
      [-3.4717937, 56.0305284],
      [-3.471581, 56.0304089],
      [-3.4713392, 56.030267],
      [-3.4712724, 56.0302278],
      [-3.4711423, 56.0301548],
      [-3.4710293, 56.0300933],
      [-3.4709574, 56.0300474],
      [-3.4708371, 56.0299826],
      [-3.4707256, 56.0299154],
      [-3.4705452, 56.0298121],
      [-3.4704517, 56.0297466],
      [-3.470445, 56.0297419],
      [-3.4702468, 56.0296107],
      [-3.4702365, 56.0296049],
      [-3.4701726, 56.0295688],
      [-3.4701236, 56.029558],
      [-3.47005, 56.0295532],
      [-3.4699342, 56.0295499],
      [-3.4698028, 56.0295482],
      [-3.4696347, 56.0295463],
      [-3.4695649, 56.0295454],
      [-3.4694175, 56.0295502],
      [-3.469338, 56.0295566],
      [-3.4693056, 56.0295622],
      [-3.4691021, 56.0295974],
      [-3.469011, 56.029619],
      [-3.4686428, 56.0297063],
      [-3.4684133, 56.0297743],
      [-3.4681171, 56.0298524],
      [-3.4678403, 56.0299175],
      [-3.4671429, 56.0300818],
      [-3.4669464, 56.0301215],
      [-3.4669289, 56.030125],
      [-3.4667591, 56.0301638],
      [-3.466585, 56.0302107],
      [-3.4663724, 56.0302824],
      [-3.4663668, 56.0302843],
      [-3.4661171, 56.03038],
      [-3.4661071, 56.0303843],
      [-3.4660284, 56.0304176],
      [-3.4659267, 56.0304626],
      [-3.465791, 56.0305315],
      [-3.4656698, 56.0306025],
      [-3.465471, 56.0307055],
      [-3.46538, 56.0307372],
      [-3.4653637, 56.0307429],
      [-3.4652557, 56.0307597],
      [-3.4650707, 56.0307825],
      [-3.4649274, 56.0307929],
      [-3.4647475, 56.0307956],
      [-3.4641602, 56.0307773],
      [-3.4641072, 56.0307712],
      [-3.4639454, 56.0307526],
      [-3.4638162, 56.0307246],
      [-3.4637387, 56.0307033],
      [-3.463679, 56.0306852],
      [-3.463623, 56.0306781],
      [-3.4635967, 56.0306806],
      [-3.4635714, 56.0306855],
      [-3.4634897, 56.0307143],
      [-3.4633394, 56.0307593],
      [-3.4631397, 56.0308479],
      [-3.4629854, 56.0309159],
      [-3.4629626, 56.030926],
      [-3.4628186, 56.030974],
      [-3.4626373, 56.0310156],
      [-3.4625093, 56.0310455],
      [-3.462444, 56.031078],
      [-3.4624277, 56.0311171],
      [-3.4624231, 56.0311665],
      [-3.4624277, 56.031229],
      [-3.4624487, 56.0313227],
      [-3.4624708, 56.0314811],
      [-3.4624693, 56.0315126],
      [-3.4624633, 56.0315387],
      [-3.4624482, 56.0315583],
      [-3.4624376, 56.031565],
      [-3.4624245, 56.0315691],
      [-3.462396, 56.0315741],
      [-3.4623683, 56.0315743],
      [-3.462335, 56.0315689],
      [-3.4623194, 56.0315664],
      [-3.4622446, 56.0315517],
      [-3.4619369, 56.0314968],
      [-3.4617172, 56.0314506],
      [-3.4608177, 56.0312692],
      [-3.4607152, 56.0312485],
      [-3.4603794, 56.0311766],
      [-3.4602157, 56.0311418],
      [-3.4601373, 56.0311251],
      [-3.4600271, 56.0310991],
      [-3.4600053, 56.0310957],
      [-3.4599895, 56.0310938],
      [-3.4599778, 56.0310943],
      [-3.4599614, 56.0310961],
      [-3.4599458, 56.0310996],
      [-3.4599372, 56.0311035],
      [-3.45993, 56.0311088],
      [-3.4599253, 56.0311143],
      [-3.4599237, 56.0311189],
      [-3.4599253, 56.0311281],
      [-3.4599332, 56.0311493],
      [-3.4599359, 56.031159],
      [-3.4599404, 56.0311741],
      [-3.4599413, 56.031177],
      [-3.4599718, 56.0312644],
      [-3.4600068, 56.0313492],
      [-3.4600318, 56.0314687],
      [-3.4600443, 56.0315279],
      [-3.4600527, 56.0315683],
      [-3.4600932, 56.0317056],
      [-3.4601455, 56.0318831],
      [-3.4601672, 56.0319567],
      [-3.4602248, 56.03224],
      [-3.4602492, 56.0323595],
      [-3.4602612, 56.0324187],
      [-3.4602763, 56.0324928],
      [-3.4602855, 56.0325382],
      [-3.4602976, 56.0325974],
      [-3.4603068, 56.0326428],
      [-3.4603212, 56.0326706],
      [-3.4603736, 56.0327717],
      [-3.4604107, 56.0328434],
      [-3.4604334, 56.0328872],
      [-3.4604631, 56.0329445],
      [-3.4605002, 56.0330161],
      [-3.4605526, 56.0331173],
      [-3.4607021, 56.0334055],
      [-3.4607317, 56.0334628],
      [-3.4608583, 56.0337072],
      [-3.460902, 56.0338096],
      [-3.4609767, 56.0339845],
      [-3.4610266, 56.0341015],
      [-3.461126, 56.0343345],
      [-3.4611759, 56.0344514],
      [-3.4612558, 56.0346384],
      [-3.4612645, 56.0346854],
      [-3.4612713, 56.0347375],
      [-3.4612544, 56.0347998],
      [-3.461171, 56.0348949],
      [-3.4610676, 56.0350023],
      [-3.460987, 56.0350985],
      [-3.4609626, 56.035126],
      [-3.4609487, 56.0351415],
      [-3.4609189, 56.0351772],
      [-3.4609037, 56.0352091],
      [-3.4608979, 56.0352364],
      [-3.460884, 56.0353041],
      [-3.4608782, 56.0353678],
      [-3.4608537, 56.03552],
      [-3.4608315, 56.0357099],
      [-3.4608047, 56.0358141],
      [-3.4607982, 56.0358357],
      [-3.4606372, 56.0358087],
      [-3.4604501, 56.0357824],
      [-3.4602196, 56.0357367],
      [-3.4599507, 56.0356931],
      [-3.4596942, 56.0356425],
      [-3.4595704, 56.0356199],
      [-3.459429, 56.0355941],
      [-3.4591043, 56.03554],
      [-3.458818, 56.0355047],
      [-3.4585491, 56.0354715],
      [-3.4584388, 56.0354618],
      [-3.4583533, 56.0354542],
      [-3.458303, 56.0354472],
      [-3.4582577, 56.0354376],
      [-3.4582117, 56.0354223],
      [-3.458175, 56.0354023],
      [-3.4581476, 56.035377],
      [-3.4581203, 56.0353412],
      [-3.4581131, 56.03532],
      [-3.4580966, 56.0353023],
      [-3.4580734, 56.0352952],
      [-3.4580517, 56.0352134],
      [-3.4580627, 56.0351609],
      [-3.4580689, 56.035093],
      [-3.4581358, 56.0347889],
      [-3.4581312, 56.0347132],
      [-3.4581228, 56.0346704],
      [-3.4581018, 56.0346166],
      [-3.4580324, 56.0345184],
      [-3.457954, 56.0344282],
      [-3.457894, 56.0343675],
      [-3.4578857, 56.0343312],
      [-3.4578741, 56.0343006],
      [-3.45782, 56.0342586],
      [-3.4577545, 56.0342504],
      [-3.4577223, 56.0342464],
      [-3.4576752, 56.0342465],
      [-3.4576218, 56.034254],
      [-3.457573, 56.0342722],
      [-3.4575372, 56.0343018],
      [-3.4553323, 56.0343735],
      [-3.4551748, 56.03437],
      [-3.4551083, 56.0343686],
      [-3.4549909, 56.0343712],
      [-3.4546499, 56.0343638],
      [-3.4540312, 56.0343136],
      [-3.453493, 56.0342111],
      [-3.4533018, 56.0341747],
      [-3.4531974, 56.034149],
      [-3.4530664, 56.0341167],
      [-3.4529579, 56.0340975],
      [-3.4520724, 56.0338794],
      [-3.4517663, 56.0338249],
      [-3.4515946, 56.0338055],
      [-3.4514879, 56.0338025],
      [-3.4514302, 56.0337957],
      [-3.4513904, 56.0337909],
      [-3.4506142, 56.0337413],
      [-3.4499538, 56.033739],
      [-3.4492395, 56.0337075],
      [-3.4479189, 56.0336096],
      [-3.4476641, 56.0335899],
      [-3.4475739, 56.0335848],
      [-3.4469616, 56.0335375],
      [-3.4468711, 56.0335292],
      [-3.4467873, 56.0335233],
      [-3.446699, 56.0335178],
      [-3.4463163, 56.0334841],
      [-3.4461185, 56.0334421],
      [-3.4460677, 56.0334164],
      [-3.4459527, 56.0333586],
      [-3.4459223, 56.0333322],
      [-3.445867, 56.0332845],
      [-3.4457475, 56.0331813],
      [-3.4456921, 56.0331334],
      [-3.4455173, 56.0329825],
      [-3.4454398, 56.0329156],
      [-3.445398, 56.0328792],
      [-3.4453429, 56.0328313],
      [-3.4448212, 56.0323772],
      [-3.4446473, 56.0322259],
      [-3.4444734, 56.0320745],
      [-3.4443545, 56.031971],
      [-3.4442995, 56.0319231],
      [-3.4442014, 56.0318377],
      [-3.4441792, 56.0318195],
      [-3.4441218, 56.0317725],
      [-3.4439403, 56.031624],
      [-3.4437205, 56.0314441],
      [-3.4436317, 56.031349],
      [-3.4435865, 56.0312923],
      [-3.4434623, 56.0311591],
      [-3.4434531, 56.0311492],
      [-3.4433672, 56.0310678],
      [-3.4432655, 56.0310098],
      [-3.4431542, 56.0309463],
      [-3.4430152, 56.0308913],
      [-3.4424852, 56.0306816],
      [-3.4417293, 56.0303823],
      [-3.4416918, 56.0303726],
      [-3.441089, 56.0302173],
      [-3.4409705, 56.0301862],
      [-3.4408866, 56.0301581],
      [-3.439861, 56.029889],
      [-3.4398017, 56.0298722],
      [-3.4395345, 56.0297964],
      [-3.4394297, 56.0297712],
      [-3.4392244, 56.0297129],
      [-3.4391966, 56.029705],
      [-3.4389228, 56.0296272],
      [-3.4387957, 56.0295587],
      [-3.4386083, 56.0295063],
      [-3.438256, 56.0294226],
      [-3.4381434, 56.0293966],
      [-3.4379148, 56.0293423],
      [-3.4377459, 56.02933],
      [-3.4376554, 56.0292869],
      [-3.4375217, 56.0292551],
      [-3.4366082, 56.0290333],
      [-3.4358837, 56.028854],
      [-3.4357594, 56.0288142],
      [-3.4352674, 56.0286923],
      [-3.434845, 56.028604],
      [-3.4347645, 56.0285872],
      [-3.4347481, 56.0285593],
      [-3.4347264, 56.0285188],
      [-3.4346888, 56.0284798],
      [-3.4346513, 56.0284646],
      [-3.4345774, 56.0284476],
      [-3.4343794, 56.0283961],
      [-3.4343379, 56.0283826],
      [-3.4342939, 56.0283623],
      [-3.4343356, 56.0283573],
      [-3.4343368, 56.0283262],
      [-3.434311, 56.0282914],
      [-3.4342098, 56.0282962],
      [-3.4338971, 56.0282991],
      [-3.4329058, 56.0282143],
      [-3.4326273, 56.0281905],
      [-3.4325793, 56.0281466],
      [-3.4325452, 56.0281155],
      [-3.4324762, 56.0280867],
      [-3.4323829, 56.0280636],
      [-3.432323, 56.0280488],
      [-3.4321982, 56.0279782],
      [-3.4321802, 56.0279643],
      [-3.4321443, 56.0279408],
      [-3.4321148, 56.0279257],
      [-3.4320827, 56.0279112],
      [-3.4320364, 56.0278952],
      [-3.4319662, 56.0278732],
      [-3.43183, 56.0278426],
      [-3.4311071, 56.0276802],
      [-3.4307562, 56.0275885],
      [-3.430702, 56.0275743],
      [-3.4306491, 56.0275606],
      [-3.4306097, 56.0275503],
      [-3.4300902, 56.0274116],
      [-3.4297703, 56.027335],
      [-3.429583, 56.0272902],
      [-3.4295169, 56.0272744],
      [-3.4290025, 56.0271215],
      [-3.4289145, 56.0270997],
      [-3.4288613, 56.0270839],
      [-3.4282592, 56.0269106],
      [-3.4281393, 56.0268757],
      [-3.4280601, 56.0268549],
      [-3.4276126, 56.0267245],
      [-3.4269391, 56.0265281],
      [-3.4267564, 56.0264749],
      [-3.4259551, 56.0262417],
      [-3.4258664, 56.0262054],
      [-3.4253968, 56.0260687],
      [-3.4253374, 56.0260511],
      [-3.425053, 56.0259669],
      [-3.4247688, 56.0258826],
      [-3.4244461, 56.0257869],
      [-3.4242028, 56.0257121],
      [-3.4232067, 56.0254059],
      [-3.4231543, 56.0254587],
      [-3.4229255, 56.0253868],
      [-3.4228493, 56.0253634],
      [-3.4227779, 56.0253419],
      [-3.4225419, 56.0252679],
      [-3.4222529, 56.0251802],
      [-3.4221531, 56.0251498],
      [-3.4220409, 56.0251157],
      [-3.4218035, 56.0250437],
      [-3.4216262, 56.0249888],
      [-3.4215482, 56.0249622],
      [-3.4215039, 56.0249485],
      [-3.4214752, 56.0249362],
      [-3.4214111, 56.0249089],
      [-3.4213049, 56.0248636],
      [-3.4211573, 56.0247835],
      [-3.4210614, 56.0247185],
      [-3.4209634, 56.02464],
      [-3.4208943, 56.0245954],
      [-3.4208293, 56.0245534],
      [-3.4207296, 56.0244738],
      [-3.42058, 56.0244007],
      [-3.4203328, 56.0243097],
      [-3.4200708, 56.0242369],
      [-3.4198506, 56.0241872],
      [-3.4197625, 56.0241702],
      [-3.4195842, 56.0241299],
      [-3.4193891, 56.0240814],
      [-3.4190825, 56.0240051],
      [-3.4189763, 56.0239803],
      [-3.4189148, 56.023964],
      [-3.4188006, 56.023934],
      [-3.4185094, 56.0238576],
      [-3.418454, 56.0238431],
      [-3.4184409, 56.0238396],
      [-3.4183324, 56.0238084],
      [-3.4182204, 56.0237761],
      [-3.418166, 56.0237605],
      [-3.4179547, 56.0236995],
      [-3.4179345, 56.0236939],
      [-3.4176475, 56.0236123],
      [-3.4175347, 56.0235802],
      [-3.4174719, 56.023557],
      [-3.4173667, 56.0235182],
      [-3.4173156, 56.0234993],
      [-3.4172433, 56.0234727],
      [-3.417061, 56.0233968],
      [-3.4168734, 56.0233113],
      [-3.4167586, 56.023242],
      [-3.4167146, 56.0232118],
      [-3.4166461, 56.0231646],
      [-3.4166355, 56.0231576],
      [-3.416596, 56.0231316],
      [-3.4164306, 56.0230229],
      [-3.4160659, 56.0227809],
      [-3.4160121, 56.0227459],
      [-3.4159722, 56.02272],
      [-3.4158912, 56.0226675],
      [-3.4158874, 56.0226655],
      [-3.4157965, 56.0226165],
      [-3.4155648, 56.0224917],
      [-3.4155232, 56.0224693],
      [-3.4153298, 56.0223697],
      [-3.415266, 56.0223369],
      [-3.4151942, 56.0223022],
      [-3.4151318, 56.0222727],
      [-3.4150678, 56.0222431],
      [-3.4149949, 56.0222143],
      [-3.4148456, 56.0221297],
      [-3.4146195, 56.0220015],
      [-3.4145805, 56.0219794],
      [-3.4145039, 56.021936],
      [-3.4143968, 56.0218686],
      [-3.4143494, 56.0218388],
      [-3.4142219, 56.021753],
      [-3.414155, 56.0216899],
      [-3.4140943, 56.0216588],
      [-3.4140655, 56.021644],
      [-3.4139376, 56.0215522],
      [-3.4139263, 56.021543],
      [-3.4138475, 56.0214967],
      [-3.4137037, 56.0213863],
      [-3.4136648, 56.0213582],
      [-3.4134971, 56.0212379],
      [-3.413437, 56.0211926],
      [-3.4133206, 56.021109],
      [-3.4130386, 56.0211373],
      [-3.4127218, 56.0211692],
      [-3.4124051, 56.0212011],
      [-3.4122179, 56.0212199],
      [-3.4121145, 56.0212311],
      [-3.4116826, 56.021272],
      [-3.4115729, 56.0212785],
      [-3.4109442, 56.0213364],
      [-3.4108391, 56.0213423],
      [-3.4105619, 56.0213675],
      [-3.4104992, 56.0213768],
      [-3.4104024, 56.0213856],
      [-3.4102542, 56.0213952],
      [-3.4100082, 56.0214139],
      [-3.4096893, 56.021438],
      [-3.4095153, 56.0214512],
      [-3.409348, 56.0215086],
      [-3.4093171, 56.0215139],
      [-3.4092757, 56.0215233],
      [-3.4092372, 56.0215342],
      [-3.4091491, 56.0215664],
      [-3.4090499, 56.0216048],
      [-3.4089959, 56.0216263],
      [-3.4089816, 56.0216332],
      [-3.4089696, 56.0216731],
      [-3.4089619, 56.0216933],
      [-3.40895, 56.0217196],
      [-3.4089343, 56.0217442],
      [-3.4089149, 56.0217696],
      [-3.4088929, 56.0217938],
      [-3.4088742, 56.021812],
      [-3.4088478, 56.0218359],
      [-3.408825, 56.0218541],
      [-3.4087808, 56.0218865],
      [-3.4087079, 56.0219213],
      [-3.4084657, 56.0219861],
      [-3.4083862, 56.0219993],
      [-3.4083135, 56.0220072],
      [-3.4082424, 56.0220115],
      [-3.4081824, 56.0220146],
      [-3.4080726, 56.0220192],
      [-3.4078745, 56.0220124],
      [-3.4074774, 56.0220242],
      [-3.4073037, 56.0220188],
      [-3.4070846, 56.0220262],
      [-3.4068644, 56.022138],
      [-3.4066429, 56.0220308],
      [-3.4065758, 56.0220291],
      [-3.4065064, 56.0220241],
      [-3.4063155, 56.0220455],
      [-3.4062277, 56.0220589],
      [-3.4062028, 56.0220632],
      [-3.4061898, 56.0220663],
      [-3.4061743, 56.0220708],
      [-3.4061563, 56.0220761],
      [-3.40614, 56.0220815],
      [-3.4061228, 56.0220878],
      [-3.4060948, 56.0220987],
      [-3.4060755, 56.0221063],
      [-3.4060649, 56.0221106],
      [-3.4059928, 56.0221347],
      [-3.4059485, 56.0221683],
      [-3.4058878, 56.0222152],
      [-3.4057825, 56.0222389],
      [-3.4058058, 56.0222733],
      [-3.4058494, 56.0223125],
      [-3.4058932, 56.0223379],
      [-3.4059392, 56.0223576],
      [-3.4059613, 56.0224215],
      [-3.4060019, 56.0224838],
      [-3.4060619, 56.0225291],
      [-3.4061265, 56.0225632],
      [-3.4061342, 56.0226044],
      [-3.4060425, 56.0227726],
      [-3.4062819, 56.0227959],
      [-3.4062835, 56.022796],
    ],
  },
};

function parseStages(markdown) {
  const stages = [];
  for (const line of markdown.split(/\r?\n/)) {
    const idMatch = /^\|\s*(\d+[a-z]?)\s*\|/.exec(line);
    if (!idMatch) continue;
    const cells = line.split("|").map((c) => c.trim());
    // ["", id, stage, miles, cumulative, est. time, car, morning, map, photos, ""]
    const id = idMatch[1];
    const day = Number(id.match(/^\d+/)[0]);
    if (!Number.isInteger(day) || day < 1) continue;
    // Other tables in the document also start rows with numbers; only the
    // walking-stage table has an arrow in the Stage column.
    if (!cells[2] || !cells[2].includes("→")) continue;
    const [from, to] = cells[2].split("→").map((s) => s.trim());
    const mileage = /^(\d+(?:\.\d+)?)(?:\s+\((\d+(?:\.\d+)?) planned\))?$/.exec(
      cells[3],
    );
    if (!mileage) {
      throw new Error(`Invalid mileage for day ${id}: "${cells[3]}"`);
    }
    const cumulative = Number(cells[4]);
    if (!Number.isFinite(cumulative)) {
      throw new Error(`Invalid cumulative mileage for day ${id}: "${cells[4]}"`);
    }
    stages.push({
      id,
      day,
      alt: id !== String(day),
      from,
      to,
      miles: Number(mileage[2] ?? mileage[1]),
      cumulative,
      estTime: cells[5],
      car: cells[6],
      morning: cells[7],
    });
  }
  if (!stages.length) throw new Error("No stage rows found in itinerary.md");
  stages.sort(
    (a, b) =>
      a.day - b.day ||
      Number(a.alt) - Number(b.alt) ||
      a.id.localeCompare(b.id),
  );
  return stages;
}

const toRad = (deg) => (deg * Math.PI) / 180;

function haversineMetres(a, b) {
  const dLat = toRad(b[1] - a[1]);
  const dLon = toRad(b[0] - a[0]);
  const s =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(a[1])) * Math.cos(toRad(b[1])) * Math.sin(dLon / 2) ** 2;
  return 2 * 6371000 * Math.asin(Math.sqrt(s));
}

function flattenRoute(route) {
  // Waymarked Trails returns Web Mercator [x, y]; convert to [lon, lat].
  const R = 6378137;
  const points = [];
  for (const segment of route.route.main) {
    for (const way of segment.ways) {
      for (const [x, y] of way.geometry.coordinates) {
        points.push([
          (x / R) * (180 / Math.PI),
          (2 * Math.atan(Math.exp(y / R)) - Math.PI / 2) * (180 / Math.PI),
        ]);
      }
    }
  }
  return points;
}

function parseGpxTrack(xml) {
  // OS Maps exports a <trk>; fall back to route points if a track is absent.
  const blocks =
    xml.match(/<trkpt\b[^>]*>/g) ?? xml.match(/<rtept\b[^>]*>/g) ?? [];
  const points = [];
  for (const block of blocks) {
    const lat = /\blat="([^"]+)"/.exec(block);
    const lon = /\blon="([^"]+)"/.exec(block);
    if (lat && lon) points.push([Number(lon[1]), Number(lat[1])]);
  }
  return points.filter(
    ([lon, lat]) => Number.isFinite(lon) && Number.isFinite(lat),
  );
}

async function actualTracks() {
  const files = new Map();
  let entries;
  try {
    entries = await readdir(ACTUAL_DIR);
  } catch {
    return files;
  }
  for (const file of entries.sort()) {
    const match = /^day-(\d{2})-.+\.gpx$/i.exec(file);
    if (!match) continue;
    const day = Number(match[1]);
    if (files.has(day)) {
      throw new Error(`More than one actual GPX for day ${day} in ${ACTUAL_DIR}`);
    }
    files.set(day, path.join(ACTUAL_DIR, file));
  }
  return files;
}

function dedupe(points, toleranceMetres = 0.5) {
  const out = [points[0]];
  for (let i = 1; i < points.length; i++) {
    if (haversineMetres(out[out.length - 1], points[i]) > toleranceMetres) {
      out.push(points[i]);
    }
  }
  return out;
}

function pointSegmentDistanceM(p, a, b) {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  if (dx === 0 && dy === 0) return Math.hypot(p[0] - a[0], p[1] - a[1]);
  let t = ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy);
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy));
}

function simplify(points, toleranceMetres) {
  if (points.length < 3) return points;
  const lat0 = toRad(points[0][1]);
  const kx = 111320 * Math.cos(lat0);
  const ky = 110540;
  const xy = points.map(([lon, lat]) => [lon * kx, lat * ky]);
  const keep = new Uint8Array(points.length);
  keep[0] = 1;
  keep[points.length - 1] = 1;
  const stack = [[0, points.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop();
    let maxDistance = -1;
    let index = -1;
    for (let i = a + 1; i < b; i++) {
      const d = pointSegmentDistanceM(xy[i], xy[a], xy[b]);
      if (d > maxDistance) {
        maxDistance = d;
        index = i;
      }
    }
    if (maxDistance > toleranceMetres && index !== -1) {
      keep[index] = 1;
      stack.push([a, index], [index, b]);
    }
  }
  return points.filter((_, i) => keep[i]);
}

function nearestIndex(points, target, fromIndex) {
  let best = { distance: Infinity, index: fromIndex };
  for (let i = fromIndex; i < points.length; i++) {
    const d = haversineMetres(points[i], target);
    if (d < best.distance) best = { distance: d, index: i };
  }
  return best;
}

const round5 = (n) => Math.round(n * 1e5) / 1e5;

function slug(value) {
  return String(value)
    .normalize("NFKD")
    .replace(/[^\x20-\x7e]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function xmlEscape(value) {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function gpxFilename(feature) {
  const p = feature.properties;
  const id = String(p.id ?? p.day).padStart(2, "0");
  return `day-${id}-${slug(p.from)}-to-${slug(p.to)}.gpx`;
}

function buildGpx(feature) {
  const p = feature.properties;
  const id = p.id ?? p.day;
  const name = `Day ${id} · ${p.from} → ${p.to}`;
  const stageNote = p.alt
    ? `alternative to stage ${p.day}`
    : `stage ${id} of 13`;
  const desc = p.actual
    ? `Fife Coastal Path, ${stageNote}: ${p.from} to ${p.to}, ` +
      `actual walked track (${p.geometryMiles} miles; ${p.miles} planned). ` +
      `Recorded on the walk, so it may include detours from the planned line. ` +
      `Stage map: ${SITE}/map.html?day=${id}`
    : p.alt
      ? `Fife Coastal Path, ${stageNote}: ${p.from} to ${p.to}, ` +
        `${p.miles} miles. Walking route via Hilton Rd from The Inn at ` +
        `Charlestown, mapped with Google Maps; the walked line may differ ` +
        `slightly from the mapped mileage. Stage map: ${SITE}/map.html?day=${id}`
      : `Fife Coastal Path, ${stageNote}: ${p.from} to ${p.to}, ` +
        `${p.miles} planned miles. Route traced from the signed path in ` +
        `OpenStreetMap (ODbL); the walked line may differ slightly from the ` +
        `planned mileage. Stage map: ${SITE}/map.html?day=${id}`;
  const points = feature.geometry.coordinates
    .map(
      ([lon, lat]) =>
        `    <rtept lat="${lat.toFixed(6)}" lon="${lon.toFixed(6)}" />`,
    )
    .join("\n");

  return (
    `<?xml version="1.0" encoding="UTF-8"?>\n` +
    `<gpx version="1.1" creator="glennh/routes" ` +
    `xmlns="http://www.topografix.com/GPX/1/1" ` +
    `xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" ` +
    `xsi:schemaLocation="http://www.topografix.com/GPX/1/1 ` +
    `http://www.topografix.com/GPX/1/1/gpx.xsd">\n` +
    `  <metadata>\n` +
    `    <name>${xmlEscape(name)}</name>\n` +
    `    <desc>${xmlEscape(desc)}</desc>\n` +
    `  </metadata>\n` +
    `  <rte>\n` +
    `    <name>${xmlEscape(name)}</name>\n` +
    `    <type>hiking</type>\n` +
    `${points}\n` +
    `  </rte>\n` +
    `</gpx>\n`
  );
}

async function main() {
  const markdown = await readFile(ITINERARY, "utf8");
  const stages = parseStages(markdown);
  console.log(`Parsed ${stages.length} stages from itinerary.md`);

  const response = await fetch(ROUTE_URL, {
    headers: { "User-Agent": "glennh-routes-map-builder/1.0" },
  });
  if (!response.ok) throw new Error(`Waymarked Trails ${response.status}`);
  const route = await response.json();

  const all = dedupe(flattenRoute(route));
  const cumulative = [0];
  for (let i = 1; i < all.length; i++) {
    cumulative.push(cumulative[i - 1] + haversineMetres(all[i - 1], all[i]));
  }
  console.log(
    `Route: ${all.length} points, ${(cumulative.at(-1) / 1000).toFixed(1)} km`,
  );

  const actualFiles = await actualTracks();
  if (actualFiles.size) {
    console.log(
      `Actual tracks: day ${[...actualFiles.keys()].sort((a, b) => a - b).join(", ")}`,
    );
  }

  const features = [];
  let boundary = 0;
  let expectedFrom = null;

  for (let s = 0; s < stages.length; s++) {
    const stage = stages[s];
    const altRoute = stage.alt ? ALT_ROUTES[stage.to] : null;
    if (stage.alt && !altRoute) {
      throw new Error(`No alternate route for day ${stage.id} to "${stage.to}"`);
    }
    if (altRoute && altRoute.from !== stage.from) {
      throw new Error(
        `Day ${stage.id} alternate route starts at "${altRoute.from}", not "${stage.from}"`,
      );
    }
    if (!stage.alt && expectedFrom && stage.from !== expectedFrom) {
      throw new Error(
        `Day ${stage.id} starts at "${stage.from}" but previous day ended at "${expectedFrom}"`,
      );
    }

    let slice;
    let lengthKm;
    let startOffset = 0;
    let endOffset = 0;
    let startIndex = null;
    let endIndex = null;
    const actualFile = stage.alt ? null : actualFiles.get(stage.day);

    if (altRoute) {
      slice = dedupe(altRoute.points);
      if (slice.length < 2) {
        throw new Error(`Day ${stage.id}: no points in alternate route`);
      }
      lengthKm = 0;
      for (let i = 1; i < slice.length; i++) {
        lengthKm += haversineMetres(slice[i - 1], slice[i]) / 1000;
      }
    } else {
      const startPoint = WAYPOINTS[stage.from];
      const endPoint = WAYPOINTS[stage.to];
      if (!startPoint) throw new Error(`No waypoint for "${stage.from}"`);
      if (!endPoint) throw new Error(`No waypoint for "${stage.to}"`);

      if (s === 0) {
        startIndex = 0;
      } else {
        startIndex = nearestIndex(all, startPoint, boundary).index;
      }
      if (s === stages.length - 1) {
        endIndex = all.length - 1;
      } else {
        endIndex = nearestIndex(all, endPoint, startIndex + 1).index;
      }
      if (endIndex <= startIndex) {
        throw new Error(`Day ${stage.id}: empty slice`);
      }

      startOffset = haversineMetres(all[startIndex], startPoint);
      endOffset = haversineMetres(all[endIndex], endPoint);
      slice = dedupe(all.slice(startIndex, endIndex + 1));
      lengthKm = (cumulative[endIndex] - cumulative[startIndex]) / 1000;

      // A recorded walk replaces the planned line for that day.
      if (actualFile) {
        const track = dedupe(parseGpxTrack(await readFile(actualFile, "utf8")));
        if (track.length < 2) {
          throw new Error(`Day ${stage.id}: no track points in ${actualFile}`);
        }
        slice = track;
        lengthKm = 0;
        for (let i = 1; i < track.length; i++) {
          lengthKm += haversineMetres(track[i - 1], track[i]) / 1000;
        }
      }
    }

    const simplified = simplify(slice, SIMPLIFY_METRES);
    const gpxFile = gpxFilename({
      properties: { id: stage.id, day: stage.day, from: stage.from, to: stage.to },
    });

    features.push({
      type: "Feature",
      properties: {
        id: stage.id,
        day: stage.day,
        from: stage.from,
        to: stage.to,
        miles: stage.miles,
        cumulative: stage.cumulative,
        estTime: stage.estTime,
        car: stage.car,
        morning: stage.morning,
        start: slice[0].map(round5),
        end: slice[slice.length - 1].map(round5),
        geometryMiles: Math.round((lengthKm * 0.621371) * 10) / 10,
        gpx: "fife-coastal-path/gpx/" + gpxFile,
        ...(stage.alt ? { alt: true } : {}),
        ...(actualFile ? { actual: true } : {}),
      },
      geometry: {
        type: "LineString",
        coordinates: simplified.map(([lon, lat]) => [round5(lon), round5(lat)]),
      },
    });

    console.log(
      `Day ${String(stage.id).padEnd(3)} ${stage.from} -> ${stage.to}: ` +
        `${stage.miles} mi` +
        (actualFile
          ? `, actual track ${(lengthKm * 0.621371).toFixed(1)} mi, ${simplified.length} points`
          : ` (geometry ${(lengthKm * 0.621371).toFixed(1)} mi), ` +
            `${simplified.length} points, endpoints ` +
            `${startOffset.toFixed(0)}/${endOffset.toFixed(0)} m off`),
    );
    if (!stage.alt) {
      boundary = endIndex;
      expectedFrom = stage.to;
    }
  }

  const geojson = {
    type: "FeatureCollection",
    metadata: {
      name: "Fife Coastal Path — daily stage tracks",
      source:
        "OpenStreetMap contributors, via Waymarked Trails; Day 2a from Google Maps",
      license: "ODbL 1.0",
      route: "https://hiking.waymarkedtrails.org/#route?id=10841122",
      actualStages: features
        .filter((f) => f.properties.actual)
        .map((f) => f.properties.day),
    },
    features,
  };
  await mkdir(path.dirname(OUT), { recursive: true });
  await writeFile(OUT, JSON.stringify(geojson) + "\n");
  console.log(`Wrote ${path.relative(ROOT, OUT)} (${features.length} features)`);

  // Clean, schema-valid GPX 1.1 routes for importing into OS Maps/AllTrails.
  // OS Maps imports <rte> route points and ignores <trk> tracks ("no routes
  // found"). Deliberately no <wpt> elements: the official FCCT file includes
  // waypoints with empty lat/lon, which strict importers reject as invalid GPX.
  await mkdir(GPX_DIR, { recursive: true });
  const written = new Set();
  for (const feature of features) {
    const file = gpxFilename(feature);
    await writeFile(path.join(GPX_DIR, file), buildGpx(feature));
    written.add(file);
  }
  for (const file of await readdir(GPX_DIR)) {
    if (file.endsWith(".gpx") && !written.has(file)) {
      await unlink(path.join(GPX_DIR, file));
    }
  }
  console.log(
    `Wrote ${written.size} GPX files in ${path.relative(ROOT, GPX_DIR)}`,
  );
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
