// Bootstrap da POC 1 (Babylon.js). Une Simulation (sim/), Gameplay (gameplay/),
// Presentation (presentation/) e Platform (platform/) com um laço de física em PASSO FIXO
// (120 Hz) e renderização interpolada.
// Fluxo: carrega o lago → MENU (o barco escolhido boia no píer, câmera girando = prévia real) → JOGO.

import {
  Engine, WebGPUEngine, Scene, Vector3, Quaternion, Color3, Color4, HemisphericLight, DirectionalLight, ShadowGenerator,
  MeshBuilder, ReflectionProbe, RenderTargetTexture, ImageProcessingConfiguration, Matrix, type AbstractEngine, type Mesh, type AbstractMesh, TransformNode,
  SceneInstrumentation,
} from "@babylonjs/core";
import { SkyMaterial } from "@babylonjs/materials/sky/skyMaterial";

import { readUrlConfig, PHYSICS_DT, MAX_SUBSTEPS } from "./core/config.ts";
import { LANG, setLang, installI18n } from "./platform/i18n.ts";
import { Speedboat } from "./sim/boat.ts";
import { JUMP_AH, JUMP_MAX_A, GPU_V } from "./sim/engineSystems.ts";
import { Wind, MS_TO_KNOTS } from "./sim/wind.ts";
import { VESSELS, PERSON_KG, smallTow, type VesselKind, type SeatId, type SpeedboatParams } from "./sim/params.ts";
import { buildJetski, JET_FOOT } from "./presentation/jetskiMesh.ts";
import { buildAirboat, AIR_FOOT, AIR_FLOOR } from "./presentation/airboatMesh.ts";
import { buildWig, WIG_FLOOR } from "./presentation/wigMesh.ts";
import { buildAmphib, AMPH_FLOOR } from "./presentation/anfibioMesh.ts";
import { TowTube } from "./sim/towTube.ts";
import { buildActivityPier, TowTubeVisual } from "./presentation/towTubeVis.ts";
import { Parasail } from "./sim/parasail.ts";
import { buildTowEyes } from "./presentation/ropeTube.ts";
import { buildWakeboat } from "./presentation/wakeboatMesh.ts";
import { buildFoiler, type FoilVisual } from "./presentation/foilMesh.ts";
import { buildLongtail, type LongtailVisual } from "./presentation/longtailMesh.ts";
import { buildInlet } from "./presentation/inletVis.ts";
import { buildRescue, type RescueVisual } from "./presentation/rescueMesh.ts";
import { Wakeboard } from "./sim/wakeboard.ts";
import { buildWakePier, buildFuelPier, WakeboardVisual } from "./presentation/wakeboardVis.ts";
import { fuelDockState } from "./sim/fuelDock.ts";
import { buildParasailPier, ParasailVisual } from "./presentation/parasailVis.ts";
import { GerstnerWater, WAVE_PRESETS } from "./sim/water.ts";
import { buildWorld, RIVER_CURRENT, RAMP, fromFrame, INLET_CURRENTS, INLET_SEA } from "./sim/world.ts";
import { buildTrailer, trailerLoadState, attachWinch, seatedBoatLocal, type TrailerLayout } from "./sim/trailer.ts";
import { TowRig, TOW_SPECS, type Pose } from "./sim/towVehicle.ts";
import { buildRamp, buildTrailerMesh, buildTowVehicle, type WheelNode } from "./presentation/ramp.ts";
import { buildRoadAndLot, buildStation } from "./presentation/station.ts";
import { buildFleet } from "./presentation/fleet.ts";
import { buildMoorings, Ropes, START_GATE } from "./presentation/mooring.ts";
import { pierBerthState, tieToPier, BuoyField, CANYON_END, berthStartPose, pierWaitSpots, pierBerth } from "./sim/mooring.ts";
import { STATION, stationObstacles, fuelBayState, parkedStall } from "./sim/station.ts";
import { WakeField, WaterWithWake } from "./sim/wake.ts";
import { v3 } from "./sim/math.ts";
import { emptyInput } from "./gameplay/vehicleInput.ts";
import { InputManager, attachTouchControls, type Action } from "./platform/input.ts";
import { WaterVisual } from "./presentation/waterMaterial.ts";
import { buildTerrain, buildTrees, buildPier } from "./presentation/environment.ts";
import { buildBoat, setNavLights, type BoatVisual } from "./presentation/boatMesh.ts";
import { BoatGearVis } from "./presentation/boatGear.ts";
import { buildHelm, toRootLocal, HELM_X } from "./presentation/helm.ts";
import { buildPilot, buildPassenger, buildPerson, type Pilot } from "./presentation/pilot.ts";
import { buildDinghy, DINGHY_FLOOR, type DinghyControls } from "./presentation/dinghyMesh.ts";
import { buildRapida } from "./presentation/rapidaMesh.ts";
import { buildTurbina } from "./presentation/turbineMesh.ts";
import { WaterInteraction } from "./presentation/waterInteraction.ts";
import { TurbineExhaustFx } from "./presentation/exhaustFx.ts";
import { GpuCart } from "./presentation/gpuCart.ts";
import { TurbinePanel } from "./presentation/turbinePanel.ts";
import { SystemsPanel } from "./presentation/systemsPanel.ts";
import type { TrimOpts } from "./presentation/levers.ts";
import { BoatCamera } from "./presentation/cameras.ts";
import { Hud, type HudOpts } from "./presentation/hud.ts";
import { EngineAudio } from "./presentation/audio.ts";

installI18n(); // inglês: traduz o DOM, as escritas futuras e os letreiros 3D (antes de montar a cena e o HUD)
const BUILD = "poc-babylon 0.84.0";
/** Escala visual da rotação da hélice (proporcional ao RPM, abaixo do limite estroboscópico). */
const PROP_VISUAL_SCALE = 0.12;

/** Presets de água: amplitude das ondas de Gerstner (física + visual) e ondulação fina (visual). */
const WATER_PRESETS = [
  { key: "vidro", label: "Água: vidro (glass)", waves: 0, ripple: 0 },
  { key: "calma", label: "Água: calma", waves: 0.35, ripple: 0.45 },
  { key: "lago", label: "Água: lago", waves: 1, ripple: 1 },
  { key: "forte", label: "Água: ondas fortes", waves: 2.5, ripple: 1.4 },
] as const;

/**
 * Combustível ao começar / reposicionar: dá para chegar pelo menos à ENTRADA do cânion, mas de propósito NÃO ao
 * fim dele (≈1 km, metade rio acima) — o melhor consumo medido é 0,28 L/km (lancha a 38 km/h) e 0,06 L/km (bote a 22 km/h). É preciso
 * abastecer no posto (estrada da rampa). Pedido do usuário.
 */
/** Carga da bateria na largada (a lancha começa desligada, com a bateria a 60 %). */
const START_BATTERY = 0.6;
// TEMPORÁRIO (pedido do usuário, v0.35): 5 L na lancha e no bote para os testes de bateria/âncora/porão.
// A regra de jogo (não chegar ao fim do cânion) volta com { lancha: 0.25, bote: 0.05 }.
// A AR-9 (dois V8, ~210 L/h a pleno) começa com 20 L e a AR-10 (turbina, ~85 L/h só em marcha lenta, ~400 L/h a
// toda) com 120 L — também temporários. A moto aquática AR-J (~72 L/h a pleno) começa com 8 L (temporário).
const START_FUEL: Record<VesselKind, number> = { lancha: 5, bote: 5, rapida: 20, turbina: 120, jetski: 8, airboat: 10, wig: 30, anfibio: 40, wake: 15, foil: 1 /* (elétrico: sem combustível) */, longtail: 15, resgate: 40 };
/** barco elétrico: carga inicial da bateria HV (a de 12 V segue START_BATTERY) */
const START_HV = 0.6; // (AR-P: 10 L, AR-W: 30 L — temporários)

/** Tudo o que pertence a uma embarcação: física, visual, comandos, pessoas. */
interface Vessel {
  kind: VesselKind;
  /** âncora + cabo e jato da bomba de porão (visual) */
  gear: BoatGearVis;
  P: SpeedboatParams;
  boat: Speedboat;
  vis: BoatVisual;
  helm: { meshes: Mesh[]; wheelGrip: import("@babylonjs/core").TransformNode; leverGrip: import("@babylonjs/core").TransformNode; update: DinghyControls["update"] };
  dinghy: DinghyControls | null;
  pilot: Pilot;
  pax: Record<string, Pilot>; // (banco → pessoa; os passageiros do AR-E são p1…p12)
  presets: { label: string; seats: SeatId[] }[];
  skeg: Mesh;
  hoursKey: string;
  /** carretinha estacionada na rampa (física) + visual (carretinha e veículo de reboque) */
  trailer: TrailerLayout;
  trailerNodes: TransformNode[];
  trailerMeshes: Mesh[];
  /** veículo + carretinha articulada (dirigível quando o barco está preso na carretinha) */
  rig: TowRig;
  trailerRoot: TransformNode;
  carRoot: TransformNode;
  carBody: TransformNode;
  carWheels: WheelNode[];
  trailerWheels: WheelNode[];
}

const boot = async () => {
  const urlKind = new URLSearchParams(location.search).get("barco");
  const cfg = readUrlConfig();
  const canvas = document.getElementById("game") as HTMLCanvasElement;
  const t0 = performance.now();

  let engine: AbstractEngine;
  if (cfg.webgpu && (await WebGPUEngine.IsSupportedAsync)) {
    const e = new WebGPUEngine(canvas, { antialias: true, stencil: false });
    await e.initAsync();
    engine = e;
  } else {
    engine = new Engine(canvas, true, { stencil: false, preserveDrawingBuffer: false, powerPreference: "high-performance" }, true);
  }
  // Resolução: usa a densidade real da tela (retina do iPhone = 3×) até o teto do perfil. Antes o celular
  // renderizava a 1/1,5 do pixel CSS — no iPhone isso dava 1/4,5 da resolução nativa (imagem borrada).
  const dprMax = Math.min(devicePixelRatio || 1, cfg.quality.maxPixelRatio);
  const dprMin = Math.min(dprMax, cfg.quality.minPixelRatio);
  let pixelRatio = dprMax;
  engine.setHardwareScalingLevel(1 / pixelRatio);
  const scene = new Scene(engine);
  scene.clearColor = new Color4(0.72, 0.8, 0.86, 1);
  scene.fogMode = Scene.FOGMODE_EXP2;
  scene.fogDensity = 0.0009;
  scene.fogColor = new Color3(0.72, 0.8, 0.86);
  scene.skipPointerMovePicking = true;
  // grupo 1 = spray (desenhado depois da água, mas respeitando a profundidade da cena)
  scene.setRenderingAutoClearDepthStencil(1, false, false, false);
  scene.imageProcessingConfiguration.toneMappingEnabled = true;
  scene.imageProcessingConfiguration.toneMappingType = ImageProcessingConfiguration.TONEMAPPING_KHR_PBR_NEUTRAL;
  scene.imageProcessingConfiguration.exposure = 1.05;

  // ---------------- luz e céu ----------------
  const sunDir = new Vector3(-0.45, 0.62, 0.55).normalize(); // direção PARA o sol
  const hemi = new HemisphericLight("hemi", new Vector3(0, 1, 0), scene);
  hemi.intensity = 0.55;
  hemi.groundColor = new Color3(0.32, 0.33, 0.3);
  const sun = new DirectionalLight("sun", sunDir.scale(-1), scene);
  sun.position = sunDir.scale(200);
  sun.intensity = 1.6;
  sun.diffuse = new Color3(1, 0.96, 0.88);

  const skyMat = new SkyMaterial("sky", scene);
  skyMat.backFaceCulling = false;
  skyMat.useSunPosition = true;
  skyMat.sunPosition = sunDir.scale(100);
  skyMat.turbidity = 4;
  skyMat.luminance = 1;
  skyMat.rayleigh = 1.6;
  skyMat.mieCoefficient = 0.004;
  skyMat.mieDirectionalG = 0.85;
  skyMat.fogEnabled = false;
  const skybox = MeshBuilder.CreateBox("skyBox", { size: 3000 }, scene);
  // câmera embaixo d'água (neblina/cor do ar × da água)
  const AIR_FOG = new Color3(0.72, 0.8, 0.86), AIR_FOG_DENSITY = 0.0009;
  const UNDER_FOG = new Color3(0.04, 0.2, 0.21);
  let underwater = false;
  const underOverlay = document.createElement("div");
  underOverlay.id = "underwater";
  document.body.appendChild(underOverlay);
  skybox.material = skyMat;
  skybox.infiniteDistance = true;
  skybox.isPickable = false;

  // ---------------- simulação ----------------
  const world = buildWorld(); // (a barreira "EM BREVE" da entrada do cânion ficou guardada: buildWorld({ canyonClosed: true }))
  const water = new GerstnerWater({ waves: WAVE_PRESETS.lago, groundHeight: world.groundHeight, currents: [RIVER_CURRENT, ...INLET_CURRENTS], local: INLET_SEA });
  const spawnPos = () => v3(world.spawn.x, 0.25, world.spawn.z);
  const waitSpots = pierWaitSpots(world.pier);
  // GPU (fonte de solo de 28 V) parada no píer, à ré da vaga, com a saída do cabo virada para a água
  const berthB = pierBerth(world.pier);
  const gpuCart = new GpuCart(scene, berthB.edgeX - 1.3, berthB.deckY, berthB.z - 4.6, 0);
  // assistente de pátio (colete amarelo de alta visibilidade) ao lado da GPU — só com a lancha de turbina
  const gpuCrewRoot = new TransformNode("gpuCrewRoot", scene);
  const gpuCrew = buildPerson(scene, gpuCrewRoot, {
    x: 0, zc: 0, prefix: "gpuCrew", skin: new Color3(0.62, 0.43, 0.3), shirt: new Color3(0.08, 0.12, 0.22),
    vest: new Color3(0.98, 0.88, 0.05), shorts: new Color3(0.14, 0.15, 0.17), cap: new Color3(0.98, 0.88, 0.05), hair: new Color3(0.1, 0.07, 0.05),
  });
  const gpuCrewSpot = new Vector3(berthB.edgeX - 0.7, berthB.deckY, berthB.z - 3.55);
  // a física enxerga a água + as marolas da esteira (o barco sente a esteira ao cruzá-la)
  const wakeField = new WakeField();
  const physWater = new WaterWithWake(water, wakeField);
  // esteira da BOIA rebocada (v0.76.2): uma segunda fonte, pequena, na mesma física e no mesmo mapa de esteira
  const tubeWake = new WakeField();
  physWater.extra.push(tubeWake);
  // esteira da PRANCHA de wakeboard (v0.77.3): outra fonte pequena
  const wkbWake = new WakeField();
  physWater.extra.push(wkbWake);

  // ---------------- cena ----------------
  const terrain = buildTerrain(scene, { terrainSubdiv: cfg.quality.terrainSubdiv, trees: cfg.quality.trees });
  const riverStrip = terrain.metadata.riverStrip as Mesh; // faixa detalhada do rio/cânion (2 m)
  const trees = buildTrees(scene, cfg.quality.trees * 2); // (v0.66: área de árvores ~2× maior, em volta do lago ampliado)
  const pierMeshes = buildPier(scene, world.pier);
  // ---- atividade: BOIA REBOCADA (píer da boia a leste do píer principal) ----
  pierMeshes.push(...buildActivityPier(scene, world.activityPier));
  const tube = new TowTube(world.activityPier);
  const tubeVis = new TowTubeVisual(scene);
  let tubeFalls = 0, tubeRider = tube.rider;
  // ---- atividade: PARASAIL (píer com plataforma de decolagem, a leste do píer da boia) ----
  pierMeshes.push(...buildParasailPier(scene, world.parasailPier));
  const para = new Parasail(world.parasailPier);
  // ---- atividade: WAKEBOARD (píer a leste do parasail) e o POSTO NÁUTICO (a oeste do píer principal) ----
  pierMeshes.push(...buildWakePier(scene, world.wakePier), ...buildFuelPier(scene, world.fuelPier));
  const wkb = new Wakeboard(world.wakePier);
  wkb.wakeMaxAge = 3; // (a água da física já tem a esteira de ≥ 3 s: o wakeboarder soma só a nova)
  const wkbVis = new WakeboardVisual(scene);
  let wkbFalls = 0, wkbJumps = 0, wkbState = wkb.state, fuelAtDock = false;
  const paraVis = new ParasailVisual(scene);
  let paraSplashes = 0, paraState = para.state;
  const buoys = pierMeshes.filter((m) => m.name === "buoy");
  const moorVis = buildMoorings(scene, world.pier);
  const ropes = new Ropes(scene);
  const buoyField = new BuoyField(); // poitas com física (boia + corrente; o casco as afasta)
  const rampMeshes = [...buildRamp(scene), ...buildRoadAndLot(scene, cfg.quality.terrainSubdiv)];
  const stationMeshes = [...buildStation(scene), ...buildFleet(scene)];
  const inletMeshes = buildInlet(scene); // molhes de pedra e as torres de sinalização da boca do cânion
  void inletMeshes;

  /** O HUD não mostra o que o barco não tem: sem trim (trimMode "none", fora o long-tail/avião, que usam a barra), sem âncora. */
  const withAutoHide = (P: typeof V.P, o: HudOpts): HudOpts => {
    const hide = new Set(o.hide ?? []);
    if (P.trimMode === "none" && !P.longTail && !P.wing) hide.add("trim");
    if (P.noAnchor) hide.add("anchor");
    if (P.directDrive || P.airProp) hide.add("gear");
    return { ...o, hide: [...hide] };
  };
  /** Esguichos de refrigeração do barco (ver BoatVisual.telltales). */
  const NO_TELLTALE = new Set<VesselKind>(["rapida", "turbina", "airboat", "wig", "anfibio", "foil", "longtail"]);
  const telltalesOf = (X: { vis: BoatVisual; kind: VesselKind }) => X.vis.telltales ?? (NO_TELLTALE.has(X.kind) ? [] : [{ node: X.vis.telltale, drive: 0, side: 1 }]);
  /** Rabetas/motores visuais (a AR-9 tem duas; as outras, uma). */
  const drivesOf = (vis: BoatVisual) => vis.drives ?? [{ engine: vis.engine, propeller: vis.propeller, propBlur: vis.propBlur }];
  // ---------------- as embarcações (as duas ficam prontas; só a escolhida aparece) ----------------
  const makeVessel = (kind: VesselKind): Vessel => {
    const P = VESSELS[kind];
    const S = P.seats;
    const boat = new Speedboat(P, spawnPos(), world.spawn.heading);
    // lancha: volante + manete no console (helm.ts); bote: cana do leme no motor (dinghyMesh.ts)
    const d = kind === "bote" ? buildDinghy(scene) : null;
    // AR-9 (dois V8) e AR-10 (turbina): visuais com piso próprio (`floor`) e o painel deslocado para o piloto
    const rap = kind === "rapida" ? buildRapida(scene) : kind === "turbina" ? buildTurbina(scene) : null;
    // moto aquática: guidão (o bocal do jato gira), gente montada no banco
    const j = kind === "jetski" ? buildJetski(scene) : null;
    // lancha pantaneira (airboat): banco alto do piloto, bastão dos lemes, hélice pusher no ar
    const ab = kind === "airboat" ? buildAirboat(scene) : null;
    // ekranoplano: cabine tandem, manche + manete, asa que dobra
    const wg = kind === "wig" ? buildWig(scene) : null;
    // anfíbio: avião de asa alta, dois lugares lado a lado, asa que dobra para trás
    const am = kind === "anfibio" ? buildAmphib(scene) : null;
    // lancha de wakeboard: casco da AR-6 com motor de centro, torre targa e lastro
    const wb = kind === "wake" ? buildWakeboat(scene) : null;
    // barco elétrico com foils: cabine com teto, piloto + 12 passageiros, foils e pod que sobem
    const fo = kind === "foil" ? buildFoiler(scene) : null;
    // long-tail tailandês: turbo diesel exposto no pivô, eixo longo, cana
    const lt = kind === "longtail" ? buildLongtail(scene) : null;
    // bote de resgate: RIB com dois motores de popa engaiolados, arco com giroflex
    const rs = kind === "resgate" ? buildRescue(scene) : null;
    const vis: BoatVisual = d ?? rap ?? j ?? ab ?? wg ?? am ?? wb ?? fo ?? lt ?? rs ?? buildBoat(scene);
    vis.meshes.push(...buildTowEyes(scene, vis.root, P, "v" + kind, [...vis.meshes], kind === "bote" ? "tube" : "transom")); // olhais de reboque fixos (sempre à vista): no espelho de popa; no bote, argolas no flutuador
    // AR-9: o mesmo painel da AR-6 (volante, manete, chave), num nó deslocado para a frente do banco do piloto
    let helmRoot = vis.root;
    if (rap || fo || rs) {
      helmRoot = new TransformNode("rapHelm", scene); helmRoot.parent = vis.root;
      helmRoot.position.set(S.helm.x - HELM_X, (rap ?? fo ?? rs)!.floor - 0.02, S.helm.z + 0.08);
    }
    const helm = d ? d.controls : lt ? lt.controls : j ? j.controls : ab ? ab.controls : wg ? wg.controls : am ? am.controls : buildHelm(scene, helmRoot);
    const pilot = d ? buildPilot(scene, vis.root, { x: S.helm.x, zc: S.helm.z, floor: DINGHY_FLOOR })
      : j ? buildPilot(scene, vis.root, { x: S.helm.x, zc: S.helm.z, floor: JET_FOOT, straddle: true })
      : ab ? buildPilot(scene, vis.root, { x: S.helm.x, zc: S.helm.z, floor: AIR_FOOT })
      : wg ? buildPilot(scene, vis.root, { x: S.helm.x, zc: S.helm.z, floor: WIG_FLOOR })
      : am ? buildPilot(scene, vis.root, { x: S.helm.x, zc: S.helm.z, floor: AMPH_FLOOR })
      : rap || fo || lt || rs ? buildPilot(scene, vis.root, { x: S.helm.x, zc: S.helm.z, floor: (rap ?? fo ?? lt ?? rs)!.floor }) : buildPilot(scene, vis.root);
    const pax: Vessel["pax"] = kind === "turbina" ? {} : rs ? Object.fromEntries((["passenger", "rearLeft", "rearRight", "p1"] as const).map((k, i) => [k, buildPassenger(scene, vis.root, S[k].x, S[k].z, "pax" + k, i, rs.floor)])) : lt ? Object.fromEntries((["p1", "p2", "p3"] as const).map((k, i) => [k, buildPassenger(scene, vis.root, S[k].x, S[k].z, "pax" + k, i, lt.floor)])) : fo ? Object.fromEntries(Array.from({ length: 12 }, (_, i) => {
      const k = `p${i + 1}` as SeatId;
      return [k, buildPassenger(scene, vis.root, S[k].x, S[k].z, "pax" + k, i, fo.floor)];
    })) : j ? {
      passenger: buildPassenger(scene, vis.root, S.passenger.x, S.passenger.z, "paxA", 0, JET_FOOT, true),
      rearLeft: buildPassenger(scene, vis.root, S.rearLeft.x, S.rearLeft.z, "paxB", 1, JET_FOOT, true),
    } : am ? {
      passenger: buildPassenger(scene, vis.root, S.passenger.x, S.passenger.z, "paxA", 0, AMPH_FLOOR),
    } : wg ? {
      passenger: buildPassenger(scene, vis.root, S.passenger.x, S.passenger.z, "paxA", 0, WIG_FLOOR),
    } : ab ? {
      passenger: buildPassenger(scene, vis.root, S.passenger.x, S.passenger.z, "paxA", 0, AIR_FLOOR),
      rearLeft: buildPassenger(scene, vis.root, S.rearLeft.x, S.rearLeft.z, "paxB", 1, AIR_FLOOR),
    } : rap ? {
      passenger: buildPassenger(scene, vis.root, S.passenger.x, S.passenger.z, "paxA", 0, rap.floor),
    } : d ? {
      passenger: buildPassenger(scene, vis.root, S.passenger.x, S.passenger.z, "paxA", 0, DINGHY_FLOOR),
      rearLeft: buildPassenger(scene, vis.root, S.rearLeft.x, S.rearLeft.z, "paxB", 1, DINGHY_FLOOR),
    } : {
      passenger: buildPassenger(scene, vis.root, -0.5, -0.22, "paxA", 0),
      rearLeft: buildPassenger(scene, vis.root, -0.45, -2.15, "paxB", 1),
      rearRight: buildPassenger(scene, vis.root, 0.45, -2.15, "paxC", 2),
    };
    const gear = new BoatGearVis(scene, vis.root, P, kind);
    vis.meshes.push(...helm.meshes, ...pilot.meshes, ...gear.meshes);
    for (const p of Object.values(pax)) vis.meshes.push(...p.meshes);
    const paxN = (n: number) => ["helm", ...Array.from({ length: n }, (_, i) => `p${i + 1}`)] as SeatId[];
    const presets = kind === "turbina" ? [
      { label: "piloto único", seats: ["helm"] as SeatId[] },
    ] : rs ? [
      { label: "só o piloto", seats: ["helm"] as SeatId[] },
      { label: "piloto + tripulante", seats: ["helm", "passenger"] as SeatId[] },
      { label: "equipe de 3", seats: ["helm", "passenger", "p1"] as SeatId[] },
      { label: "equipe completa (5)", seats: ["helm", "passenger", "rearLeft", "rearRight", "p1"] as SeatId[] },
    ] : lt ? [
      { label: "só o piloto", seats: paxN(0) },
      { label: "piloto + 1", seats: paxN(1) },
      { label: "piloto + 2", seats: paxN(2) },
      { label: "tripulação completa (4)", seats: paxN(3) },
    ] : fo ? [
      { label: "só o piloto", seats: paxN(0) },
      { label: "piloto + 4", seats: paxN(4) },
      { label: "piloto + 8", seats: paxN(8) },
      { label: "lotado (13)", seats: paxN(12) },
    ] : am ? [
      { label: "só o piloto", seats: ["helm"] as SeatId[] },
      { label: "piloto + passageiro (lado a lado)", seats: ["helm", "passenger"] as SeatId[] },
    ] : wg ? [
      { label: "só o piloto", seats: ["helm"] as SeatId[] },
      { label: "piloto + passageiro (tandem)", seats: ["helm", "passenger"] as SeatId[] },
    ] : ab ? [
      { label: "só o piloto", seats: ["helm"] as SeatId[] },
      { label: "piloto + 1 na frente", seats: ["helm", "passenger"] as SeatId[] },
      { label: "lotada (3)", seats: ["helm", "passenger", "rearLeft"] as SeatId[] },
    ] : j ? [
      { label: "só o piloto", seats: ["helm"] as SeatId[] },
      { label: "piloto + garupa", seats: ["helm", "passenger"] as SeatId[] },
      { label: "lotada (3)", seats: ["helm", "passenger", "rearLeft"] as SeatId[] },
    ] : rap ? [
      { label: "só o piloto", seats: ["helm"] as SeatId[] },
      { label: "piloto + navegador", seats: ["helm", "passenger"] as SeatId[] },
    ] : d ? [
      { label: "só o piloto", seats: ["helm"] as SeatId[] },
      { label: "piloto + 1 no meio", seats: ["helm", "passenger"] as SeatId[] },
      { label: "piloto + 1 na popa", seats: ["helm", "rearLeft"] as SeatId[] },
      { label: "lotado (3)", seats: ["helm", "passenger", "rearLeft"] as SeatId[] },
    ] : [
      { label: "só o piloto", seats: ["helm"] as SeatId[] },
      { label: "piloto + carona", seats: ["helm", "passenger"] as SeatId[] },
      { label: "piloto + 2 na popa", seats: ["helm", "rearLeft", "rearRight"] as SeatId[] },
      { label: "lotada (4)", seats: ["helm", "passenger", "rearLeft", "rearRight"] as SeatId[] },
    ];
    // horímetro persistente (por navegador e por barco)
    const hoursKey = kind === "lancha" ? "aquarush.engineHours" : "aquarush.engineHours." + kind;
    try { const h = Number(localStorage.getItem(hoursKey)); boat.systems.engineHours = Number.isFinite(h) && h > 0 ? h : kind === "bote" ? 112.4 : kind === "rapida" ? 8.6 : kind === "turbina" ? 214.0 : kind === "jetski" ? 23.5 : kind === "airboat" ? 412.0 : kind === "wig" ? 86.0 : kind === "anfibio" ? 148.0 : kind === "wake" ? 64.0 : kind === "foil" ? 9.0 : kind === "longtail" ? 1680.0 : kind === "resgate" ? 520.0 : 37.2; } catch { boat.systems.engineHours = 37.2; }
    boat.systems.fuelL = START_FUEL[kind];
    vis.root.setEnabled(false);
    // carretinha do tamanho do barco + veículo (bote: carro comum; lancha: caminhonete)
    const trailer = buildTrailer(P);
    const tm = buildTrailerMesh(scene, trailer);
    const tv = buildTowVehicle(scene, trailer);
    tm.root.setEnabled(false); tv.root.setEnabled(false);
    return { kind, gear, P, boat, vis, helm, dinghy: d ? d.controls : null, pilot, pax, presets, skeg: vis.meshes.find((m) => m.name === "skeg")!, hoursKey,
      trailer, trailerNodes: [tm.root, tv.root], trailerMeshes: [...tm.meshes, ...tv.meshes],
      rig: new TowRig(trailer, TOW_SPECS[!smallTow(kind) ? "pickup" : "car"], world.groundHeight), trailerRoot: tm.root, carRoot: tv.root,
      carBody: tv.body, carWheels: tv.wheels, trailerWheels: tm.wheels };
  };
  const vessels: Record<VesselKind, Vessel> = { lancha: makeVessel("lancha"), bote: makeVessel("bote"), rapida: makeVessel("rapida"), turbina: makeVessel("turbina"), jetski: makeVessel("jetski"), airboat: makeVessel("airboat"), wig: makeVessel("wig"), anfibio: makeVessel("anfibio"), wake: makeVessel("wake"), foil: makeVessel("foil"), longtail: makeVessel("longtail"), resgate: makeVessel("resgate") };
  const allVessels = Object.values(vessels);
  const isKind = (k: string | null): k is VesselKind => k === "lancha" || k === "bote" || k === "rapida" || k === "turbina" || k === "jetski" || k === "airboat" || k === "wig" || k === "anfibio" || k === "wake" || k === "foil" || k === "longtail" || k === "resgate";
  let V = vessels[isKind(urlKind) ? urlKind : "lancha"];
  const allBoatMeshes = allVessels.flatMap((x) => x.vis.meshes).filter((m) => m.name !== "propDisc");
  const staticExtras = [...rampMeshes, ...stationMeshes, ...moorVis.meshes, ...gpuCart.meshes, ...allVessels.flatMap((x) => x.trailerMeshes)];

  // ambiente para os materiais PBR (céu + margens, renderizado uma vez)
  const probe = new ReflectionProbe("envProbe", 128, scene);
  probe.position = new Vector3(0, 6, 0);
  probe.refreshRate = RenderTargetTexture.REFRESHRATE_RENDER_ONCE;
  probe.renderList!.push(skybox, terrain, riverStrip, trees);
  scene.environmentTexture = probe.cubeTexture;

  const cam = new BoatCamera(scene, canvas);
  cam.ground = (x, z) => world.groundHeight(x, z);
  scene.activeCamera = cam.cam;

  let depth = null;
  if (cfg.quality.depthEffects) {
    depth = scene.enableDepthRenderer(cam.cam, false, true);
    // (a lista é refeita em `setRenderLists` com só o barco ativo — v0.73.1)
    depth.getDepthMap().renderList = [terrain, riverStrip, ...pierMeshes];
  }

  const fx = new WaterInteraction(scene, wakeField, { particles: cfg.quality.particles, wakeTexture: cfg.quality.wakeTexture });
  fx.wakeMap.extra.push(tubeWake, wkbWake); // (a boia e a prancha também desenham a esteira delas)
  const exhaustFx = new TurbineExhaustFx(scene); // fumaça e fogo do escape da turbina (AR-10)
  const waterVis = new WaterVisual(scene, {
    resolution: cfg.quality.waterResolution, innerExtent: 80, outerExtent: 3600, depth, wake: fx.wake, reflectionSize: cfg.quality.reflection,
  });
  waterVis.sunDir = sunDir;
  waterVis.fogDensity = scene.fogDensity;
  let shadowGen: ShadowGenerator | null = null;
  /**
   * DESEMPENHO (v0.73.1): o reflexo da água, a sombra e o mapa de profundidade redesenham a cena — antes com TUDO (os 7
   * conjuntos estacionados no pátio, a frota de exposição, o posto, as carretinhas: ~3100 malhas). Medido no navegador:
   * só o reflexo custava ~15 ms por quadro (27 → 41 fps sem ele). Agora as três listas têm só o que aparece perto da água:
   * o barco ativo (com as pessoas e a carretinha dele), os píeres, o terreno, as árvores e a boia. Refeitas a cada troca.
   */
  const setRenderLists = () => {
    const active = [...V.vis.meshes.filter((m) => m.name !== "propDisc"), ...V.trailerMeshes, ...tubeVis.meshes, ...paraVis.meshes, ...wkbVis.meshes];
    waterVis.setReflectionList([skybox, terrain, riverStrip, trees, ...pierMeshes, ...active]);
    if (depth) depth.getDepthMap().renderList = [terrain, riverStrip, ...pierMeshes, ...active];
    if (shadowGen) shadowGen.getShadowMap()!.renderList = [...pierMeshes, trees, ...active.filter((m) => m.name !== "windshield")];
  };

  if (cfg.quality.shadows > 0) {
    const sg = new ShadowGenerator(cfg.quality.shadows, sun);
    shadowGen = sg;
    sg.usePercentageCloserFiltering = true;
    sg.bias = 0.002;
    // (quem PROJETA sombra é definido em `setRenderLists`; aqui só quem RECEBE)
    for (const m of allBoatMeshes) m.receiveShadows = true;
    for (const m of staticExtras) m.receiveShadows = true;
    trees.receiveShadows = true;
    for (const m of pierMeshes) m.receiveShadows = true;
    sun.autoUpdateExtends = false;
    sun.shadowMinZ = 1;
    sun.shadowMaxZ = 400;
    sun.orthoLeft = -40; sun.orthoRight = 40; sun.orthoTop = 40; sun.orthoBottom = -40;
  }

  const input = new InputManager(window);
  const ui = document.getElementById("ui")!;
  attachTouchControls(ui, input);
  const hud = new Hud();
  const audio = new EngineAudio(V.P.cylinders);
  const startAudio = () => audio.start();
  window.addEventListener("keydown", startAudio);
  window.addEventListener("pointerdown", startAudio);

  const GEAR_MSG = { F: "F — frente engatada (lenta)", N: "N — neutro (sem empuxo)", R: "R — ré engatada (lenta)" } as const;
  // câmbio hidráulico (AR-10) com a turbina parada: a manete mexe, mas não engata
  input.onGearChange = (g) => sysToast(g !== "N" && V.P.hydraulicShift && V.boat.engine !== "running" ? `Manete em ${g}: SEM PRESSÃO na caixa hidráulica — com a turbina parada a marcha não engata` : GEAR_MSG[g]);

  let occIdx = 0;
  const applyOccupants = (i: number, toast = true) => {
    occIdx = (i + V.presets.length) % V.presets.length;
    const pr = V.presets[occIdx];
    if (V.boat.capsized) { hud.showToast("Com o barco virado não dá — R para recomeçar"); return; }
    // quem não embarca fica em pé no píer, ao lado da vaga, esperando (ver o laço das pessoas no quadro)
    V.boat.occupants = pr.seats.map((seat) => ({ seat, mass: PERSON_KG }));
    hud.setOccupants(`${pr.seats.length} · ${pr.label}`);
    const waiting = Object.keys(V.pax).length + 1 - pr.seats.length;
    if (toast) hud.showToast(`Embarcaram: ${pr.label} (${pr.seats.length * PERSON_KG} kg a bordo)${waiting ? ` — ${waiting} ${waiting > 1 ? "ficam" : "fica"} no píer` : ""}`);
  };
  document.getElementById("h-occ")!.addEventListener("click", () => input.pushAction("occupants"));

  // vento (T): 5 níveis — no lago só deriva e carneirinhos; as ondas ficam no preset de água (0/G/1/2/3/V)
  const wind = new Wind();
  let waterPreset = 2;
  const applyEnv = () => {
    const p = WATER_PRESETS[waterPreset];
    water.intensity = p.waves;
    waterVis.ripple = p.ripple;
    waterVis.whitecaps = wind.def.whitecaps;
  };
  const applyWater = (i: number, toast = true) => {
    waterPreset = (i + WATER_PRESETS.length) % WATER_PRESETS.length;
    const p = WATER_PRESETS[waterPreset];
    applyEnv();
    hud.setWater(p.key);
    if (toast) hud.showToast(p.label);
  };
  const applyWind = (i: number, toast = true) => {
    wind.setLevel(i);
    applyEnv();
    hud.setWind(wind.def.key);
    if (toast) hud.showToast(`Vento: ${wind.def.label}${wind.def.speed > 0 ? ` — o barco deriva e adorna${wind.def.whitecaps > 0 ? "; carneirinhos na água" : ""}` : ""} · T muda`);
  };
  applyWater(1, false); // sempre começa em "1 — calma"
  applyWind(0, false);  // e sem vento
  document.getElementById("h-water")!.addEventListener("click", () => input.pushAction("waterNext"));
  document.getElementById("h-wind")!.addEventListener("click", () => input.pushAction("wind"));

  // ---------------- estado do laço ----------------
  let acc = 0;
  let paused = false;
  let lights = false;
  let mode: "menu" | "game" = "menu";
  const prevPos = new Vector3(), curPos = new Vector3();
  const prevRot = new Quaternion(), curRot = new Quaternion();
  const snap = (dst: Vector3, q: Quaternion) => { const b = V.boat; dst.set(b.pos.x, b.pos.y, b.pos.z); q.set(b.rot.x, b.rot.y, b.rot.z, b.rot.w); };
  let fpsSmooth = 60, resT = 0;
  let lastStartFail = "", lowFuelWarned = false, trimRelayWarned = false, neutralRevWarned = false, lastJumperOff = 0, lastJumperTrips = 0, lastGpuOff = 0, lastGpuState = "off", lastAnchorState = "recolhida", lastBilgeAlarm = false, lastExtFault = false, lastReboarded = 0, lastRighted = 0, lastRunCount = 0, boomWarned = false, lastSwamped = false, lastSunk = false, windHudT = 0;
  const qTilt = new Quaternion(), qSteer = new Quaternion();
  let lastGear = V.boat.telemetry.gear;
  let tiltWarned = false, intakeWarned = false, capsizeWarned = false;
  let lastPin = 0;
  let lastStall = "";
  let hoursSaveT = 0;
  let physMs = 0;
  let simTime = 0;
  let trailerDone = false;
  let lastDamage = 0;
  // amarração (vaga do píer / poitas): amarra sozinho na posição certa; M solta; só rearma longe do ponto
  let moorArmed = true, moorWhere = "";
  // no carro com o barco amarrado (píer/poita): o barco continua na física; o comando vai para o veículo
  let carOnly = false, lastStall2 = -1;
  let hornPulse = 0, reachedEnd = false;
  const enterCar = () => {
    carOnly = true; setPeopleVisible(false);
    camToBoat();
    if (cam.mode === "cockpit") { cam.toggle(); hud.setCamera(cam.mode); setCockpitHead(false); }
    cam.resetOrbit();
    hud.showToast(`Barco amarrado. Você está ${!smallTow(V.kind) ? "na caminhonete" : "no carro"} (carretinha vazia): W/S/A/D · estacione numa vaga do pátio · K volta ao barco`);
  };
  const leaveCar = (toast = true) => { carOnly = false; setPeopleVisible(true); cam.resetOrbit(); if (toast) hud.showToast("De volta ao barco"); };
  let ctxKey = "";
  /** A barra de atalhos ocupa só o espaço à esquerda dos relógios do HUD; com muitos botões ela cresce para cima. */
  const fitCtxBar = () => {
    const g = document.getElementById("gauges")?.getBoundingClientRect();
    if (g && g.width > 0 && innerWidth > 900) ctxBar.style.maxWidth = `${Math.max(240, g.left - 36)}px`;
    else ctxBar.style.maxWidth = "";
  };
  window.addEventListener("resize", fitCtxBar);
  const ctxBar = document.getElementById("ctx-keys")!;
  ctxBar.addEventListener("click", (e) => { const a = (e.target as HTMLElement).closest<HTMLElement>("[data-a]")?.dataset.a; if (a) input.pushAction(a as Action); });
  // ---- dirigindo o veículo de reboque (barco preso na carretinha pela cinta) ----
  let driving = false;
  let manualBoat = false; // o jogador trouxe o comando para o barco com a cinta presa
  let strapT = 0;
  const boatOnTrailer = new Matrix(); // pose do barco no referencial da carretinha (fixa enquanto preso)
  const poseMatrix = (p: Pose) => Matrix.Compose(Vector3.One(), Quaternion.FromEulerAngles(p.pitch, p.yaw, 0), new Vector3(p.x, p.y, p.z));
  const placeRigOf = (X: Vessel) => {
    const c = X.rig.carPose(), t = X.rig.trailerPose();
    X.carRoot.position.set(c.x, c.y, c.z); X.carRoot.rotationQuaternion = Quaternion.FromEulerAngles(c.pitch, c.yaw, c.roll ?? 0); // roll > 0 = lado direito (+X local) mais alto
    // rodas: giram com a velocidade, as da frente esterçam; carroceria inclina com a transferência de carga
    for (const w of X.carWheels) { w.spin.rotation.x = X.rig.wheelSpin; if (w.front) w.steer.rotation.y = X.rig.steer; }
    for (const w of X.trailerWheels) w.spin.rotation.x = X.rig.trailerWheelSpin;
    const k = !smallTow(X.kind) ? 0.007 : 0.009;
    X.carBody.rotation.x += (Math.max(-0.05, Math.min(0.05, -X.rig.accLong * k)) - X.carBody.rotation.x) * 0.15;
    X.carBody.rotation.z += (Math.max(-0.06, Math.min(0.06, X.rig.accLat * k * 1.4)) - X.carBody.rotation.z) * 0.15;
    X.trailerRoot.position.set(t.x, t.y, t.z); X.trailerRoot.rotationQuaternion = Quaternion.FromEulerAngles(t.pitch, t.yaw, 0);
    X.trailer.collider.pose = t; // os colisores da carretinha acompanham o veículo
  };
  const placeRig = () => placeRigOf(V);
  /**
   * O OUTRO barco fica estacionado no pátio, na carretinha, engatado no veículo dele (só visual + obstáculo).
   * Pessoas escondidas (estão no bar/loja); motor levantado para o transporte.
   */
  const parkInLot = (X: Vessel, spot = 0) => {
    const pk = STATION.parking[spot];
    if (X.P.wing) { X.boat.wingFolded = true; X.vis.snapFold?.(true); } // (ekranoplano: asa dobrada na carretinha)
    (X.vis as FoilVisual).snapFoils?.(0); // (hydrofoil: foils recolhidos na carretinha)
    X.rig.placeAt(pk.x, pk.z, pk.yaw);
    placeRigOf(X);
    for (const n of X.trailerNodes) n.setEnabled(true);
    X.vis.root.setEnabled(true);
    for (const p of [X.pilot, ...Object.values(X.pax)]) { p.board(X.vis.root); p.group.setEnabled(false); }
    const seat = seatedBoatLocal(X.P, X.trailer, 0);
    const m = Matrix.Compose(Vector3.One(), Quaternion.RotationYawPitchRoll(Math.PI, 0, 0), new Vector3(0, seat.y, seat.z)).multiply(poseMatrix(X.rig.trailerPose()));
    const sc = new Vector3(), q = new Quaternion(), tr = new Vector3();
    m.decompose(sc, q, tr);
    X.vis.root.position.copyFrom(tr); X.vis.root.rotationQuaternion = q;
    for (const dr of drivesOf(X.vis)) { // motor(es) levantado(s)
      dr.engine.rotationQuaternion = Quaternion.RotationAxis(Vector3.Right(), X.P.tiltMax * 0.85);
      dr.propBlur.alpha = 0;
    }
  };
  /** Obstáculos do veículo ativo: prédios, ilhas, colunas e o conjunto estacionado do outro barco. */
  const setObstacles = () => {
    const pr = world.pier;
    V.rig.obstacles = [...stationObstacles(), ...allVessels.filter((o) => o !== V).flatMap((o) => [o.rig.carObb(), o.rig.trailerObb()]),
      { x: pr.shoreX + 0.6, z: pr.shoreZ - 12.9, hw: 7.2, hl: 6.2, yaw: 0 }, // restaurante + varanda + balcão
      { x: pr.shoreX + 15, z: pr.shoreZ - 15, hw: 6.5, hl: 4.5, yaw: 0 },   // piscina
      { x: pr.shoreX, z: pr.shoreZ - 3, hw: pr.width / 2, hl: 3, yaw: 0 }]; // começo do píer
  };
  /** Atracado (amarrado) na vaga do píer: é onde fica a GPU. */
  const docked = () => moorWhere === "píer" && V.boat.mooringLines.length > 0;
  /** Componente lateral (X local do barco) de um vetor do mundo no plano XZ: > 0 = boreste. */
  const rotInvXZ = (dx: number, dz: number) => { const r = V.boat.right; return dx * r.x + dz * r.z; };
  const setPeopleVisible = (on: boolean) => { for (const p of [V.pilot, ...Object.values(V.pax)]) p.group.setEnabled(on); };
  // ---- abastecimento no posto ----
  let fueling = false, fuelAdded = 0, rideRepT = 0, lastHvPhase = "off";
  /** tanque cheio (barco elétrico: bateria HV cheia) */
  const tankFull = () => V.boat.hv ? V.boat.hv.soc >= 0.995 : V.boat.systems.fuelL >= V.boat.systems.p.tankLiters - 0.05;
  /** aviso de fim de abastecimento (elétrico: kWh carregados) */
  const fuelMsg = (what: string) => V.boat.hv ? `${what === "Abastecimento interrompido" ? "Carga interrompida" : what}: +${fuelAdded.toFixed(1)} kWh — bateria HV em ${Math.round(V.boat.hv.soc * 100)} %` : `${what}: +${fuelAdded.toFixed(1)} L`;
  const FUEL_RATE: Record<VesselKind, number> = { lancha: 1.5, bote: 0.4, rapida: 1.5, turbina: 2.0, jetski: 0.8, airboat: 1.0, wig: 1.0, anfibio: 1.0, wake: 1.5, foil: 0, longtail: 1.0, resgate: 1.5 }; // L/s (bomba de posto ~ 40 L/min; galão portátil mais devagar)
  /** Passa o comando para o veículo: o barco fica preso na carretinha (cinta + bunks) e as pessoas vão para o carro. */
  const startDriving = () => {
    const b = V.boat;
    // (o motor do barco fica como estava: P, E/Q e luzes continuam; acelerador e direção passam ao veículo)
    // o guincho puxa o barco até a proa encostar e ele assenta centralizado no berço (mesmo se entrou
    // flutuando numa carretinha funda): pose fixa no referencial da carretinha durante o reboque
    const seat = seatedBoatLocal(b.params, V.trailer, 0);
    Matrix.ComposeToRef(Vector3.One(), Quaternion.RotationYawPitchRoll(Math.PI, 0, 0), new Vector3(0, seat.y, seat.z), boatOnTrailer);
    driving = true;
    if (tube.hooked) tube.dock(); // (rebocando a carretinha: a boia volta ao píer dela)
    if (para.hooked) para.dock();
    if (wkb.hooked) wkb.dock();
    if (b.params.wing && !b.wingFolded) { b.wingFolded = true; sysToast("Asa dobrada para a carretinha (as pontas sobem nas dobradiças)"); }
    setPeopleVisible(false);
    camToBoat();
    if (cam.mode === "cockpit") { cam.toggle(); hud.setCamera(cam.mode); setCockpitHead(false); }
    cam.resetOrbit();
    hud.showToast(`Barco preso. Acelerador e direção agora são ${!smallTow(V.kind) ? "da caminhonete" : "do carro"} (W/S/A/D); o motor do barco continua no P e no E/Q. U passa o comando ao barco`);
  };
  /** Desengata: solta a cinta; se estiver dirigindo, o comando volta para o barco (a carretinha fica onde está). */
  /** A carretinha está na água o suficiente para o barco sair flutuando (água sobre a traseira do berço)? */
  const trailerInWater = () => trailerLoadState(V.boat, V.trailer).bunkDepth > 0.25;
  /** Comando do carro → barco, com a cinta ainda presa (ex.: ligar o motor do barco no seco). */
  const toBoatKeepStrap = () => {
    const b = V.boat;
    driving = false; manualBoat = true; strapT = 0;
    b.vel = v3(); b.angVel = v3();
    setPeopleVisible(true);
    snap(curPos, curRot); snap(prevPos, prevRot);
    hud.showToast(trailerInWater() ? "Comando no barco (cinta ainda presa). U de novo solta a cinta" : "Comando no barco (cinta presa, no seco). U volta ao carro");
  };
  /**
   * U: no carro → passa o comando ao barco (cinta presa). No barco preso: com a carretinha na água solta a
   * cinta; no seco só volta o comando ao carro.
   */
  const uKey = () => {
    if (carOnly) { leaveCar(); return; }
    if (driving) { toBoatKeepStrap(); return; }
    if (V.boat.winchStrap) { if (trailerInWater()) unhitch(); else { manualBoat = false; startDriving(); } return; }
    hud.showToast("O barco não está preso na carretinha");
  };
  const unhitch = () => {
    const b = V.boat;
    if (!b.winchStrap && !driving) { hud.showToast("O barco não está preso na carretinha"); return; }
    manualBoat = false;
    b.winchStrap = null;
    trailerDone = true; // não prende de novo até o barco sair do berço
    if (b.params.wing && b.wingFolded) { b.wingFolded = false; sysToast("Asa desdobrada e travada: pronta para decolar"); }
    strapT = 0;
    if (driving) {
      driving = false;
      b.vel = v3(); b.angVel = v3();
      setPeopleVisible(true);
      snap(curPos, curRot); snap(prevPos, prevRot);
    }
    hud.showToast("Cinta solta: barco desengatado. Na água, dê ré com o motor (baixe o motor antes: E/Q) para sair da carretinha");
  };
  const stopDriving = () => {
    driving = false; strapT = 0;
    V.rig.reset(); placeRig();
    setPeopleVisible(true);
  };
  const trailerChip = document.getElementById("h-trailer")!;
  /** chip do modo de teste "força ×N" (tecla *: ×1 → ×2 → … → ×5 → ×1) */
  const powerChip = document.getElementById("h-power")!;

  document.getElementById("h-build")!.textContent = `${BUILD} · ${engine.isWebGPU ? "WebGPU" : "WebGL" + (engine as Engine).webGLVersion} · q=${cfg.quality.name}`;

  // câmera no EQUIPAMENTO rebocado (boia ou parasail): C cicla 3ª barco → 1ª barco → 3ª equipamento → 1ª equipamento
  let camEquip = false;
  const towedEquip = (): "tube" | "para" | "wake" | null => (driving || carOnly ? null : tube.hooked ? "tube" : para.hooked ? "para" : wkb.hooked ? "wake" : null);
  const setRiderHead = (hidden: boolean) => {
    for (const m of [...tubeVis.meshes, ...paraVis.meshes, ...wkbVis.meshes]) if (/^(tubeRider|psFlyer|wkRider)(Head|Jaw|Nose|Ear|Hair|Cap|Glasses|Neck)/.test(m.name)) m.setEnabled(!hidden);
  };
  const camLabel = () => {
    const eq = towedEquip();
    if (camEquip && eq) hud.setCamera(cam.mode, `${eq === "tube" ? "BOIA" : eq === "wake" ? "WAKEBOARD" : "PARASAIL"} ${cam.mode === "cockpit" ? "(1ª)" : "(3ª)"}`);
    else hud.setCamera(cam.mode);
  };
  /** volta a câmera para o barco (3ª pessoa se estava no equipamento) */
  const camToBoat = () => {
    if (!camEquip) return;
    camEquip = false; setRiderHead(false);
    if (cam.mode === "cockpit") cam.toggle();
    cam.resetOrbit(); camLabel();
  };
  let lastBallastDir: -1 | 1 = 1;
  const setCockpitHead = (hidden: boolean) => {
    // no cockpit a câmera fica na cabeça do piloto: esconde cabeça/tronco (mãos e pernas continuam visíveis)
    for (const m of V.vis.meshes) if (/^pilot(Head|Jaw|Nose|Ear|Hair|Cap|Glasses|Neck)/.test(m.name)) m.setEnabled(!hidden);
  };

  /** Ativa uma embarcação (mostra, configura HUD/câmera/som/ajuda) e a põe no píer. */
  const activate = (kind: VesselKind) => {
    if (V.kind !== kind) {
      try { localStorage.setItem(V.hoursKey, String(V.boat.systems.engineHours)); } catch { /* sem storage */ }
      for (const p of [V.pilot, ...Object.values(V.pax)]) p.board(V.vis.root);
    }
    V = vessels[kind];
    allVessels.filter((o) => o !== V).forEach((o, i) => parkInLot(o, i)); // os outros conjuntos ficam no pátio do posto
    V.vis.root.setEnabled(true);
    // carretinha deste barco na rampa (visual + colisores do berço, postes-guia e batente)
    for (const n of V.trailerNodes) n.setEnabled(true);
    world.trailers = [V.trailer.collider];
    trailerDone = false;
    if (driving) { for (const p of allVessels) for (const q of [p.pilot, ...Object.values(p.pax)]) q.group.setEnabled(true); }
    driving = false; strapT = 0; V.rig.reset(); placeRig(); setObstacles();
    fueling = false;
    for (const p of [V.pilot, ...Object.values(V.pax)]) p.group.setEnabled(true);
    const isBote = kind === "bote";
    hud.anchorRodeMax = V.P.anchor.rodeMax;
    const twin = V.boat.units.length > 1;
    const turbine = !!V.P.turbine;
    const isJet = kind === "jetski";
    const isAir = kind === "airboat";
    const isWig = kind === "wig";
    const isPlane = kind === "anfibio";
    const isFoil = kind === "foil";
    const isLong = kind === "longtail";
    const isRescue = kind === "resgate";
    const flyer = isWig || isPlane; // comandos de avião (manche, ailerons, leme, manete que fica)
    input.ibbMode = isJet; input.ibbBraking = false; // S segurado em F = freio do iBB
    input.fixedForward = isAir || flyer || isLong; // (long-tail: sem embreagem nem ré) // airboat / ekranoplano: hélice de passo fixo sem câmbio — W só acelera
    input.flightMode = flyer; input.resetFlight(); // ekranoplano: W/S manche, A/D ailerons, < > leme, ↑/↓ manete
    {
      const ws = document.getElementById("help-ws")!, ad = document.getElementById("help-ad")!;
      ws.innerHTML = flyer ? "<kbd>W</kbd><kbd>S</kbd> manche: W nariz para baixo, S para cima · <kbd>↑</kbd><kbd>↓</kbd> manete (fica onde parar)" : "<kbd>W</kbd><kbd>S</kbd> manete: toque F/N/R, segure acelera";
      ad.innerHTML = flyer ? "<kbd>A</kbd><kbd>D</kbd> ailerons · <kbd>&lt;</kbd><kbd>&gt;</kbd> leme" : "<kbd>A</kbd><kbd>D</kbd> direção";
    }
    hud.configure(withAutoHide(V.P, isBote ? { speedMax: 60, temp: true, battery: false, trimPins: V.P.trimPins.length, gear: "dial" }
      : isJet ? { speedMax: 120, temp: true, battery: true, trimPins: 0, gear: "bar", rpmMax: 9000, rpmRed: 8000, jet: true }
      : isAir ? { speedMax: 120, temp: true, battery: true, trimPins: 0, gear: "bar", rpmMax: 3000, rpmRed: 2700, hide: ["anchor", "gear", "draft", "trim"] }
      : isWig ? { speedMax: 180, temp: true, battery: true, trimPins: 0, gear: "bar", rpmMax: 6000, rpmRed: 5800, hide: ["anchor", "gear", "draft"], wig: true }
      : isPlane ? { speedMax: 220, temp: true, battery: true, trimPins: 0, gear: "bar", rpmMax: 6000, rpmRed: 5800, hide: ["anchor", "gear", "draft"], plane: true }
      : turbine ? { speedMax: 180, temp: true, battery: true, trimPins: 0, gear: "bar", turbine }
      : isFoil ? { speedMax: 60, temp: true, battery: true, trimPins: 0, gear: "bar", electric: true, hide: ["trim"] }
      : isRescue ? { speedMax: 100, temp: true, battery: true, trimPins: 0, gear: "bar", twin: true }
      : isLong ? { speedMax: 120, temp: true, battery: true, trimPins: 0, gear: "bar", rpmMax: 4500, rpmRed: 4000, hide: ["gear", "trim"], diesel: true }
      : { speedMax: twin ? 140 : 100, temp: true, battery: true, trimPins: 0, gear: "bar", twin, ballast: !!V.P.ballast }));
    document.getElementById("help-twin")!.style.display = twin ? "" : "none";
    document.getElementById("help-trim")!.innerHTML = isBote
      ? "<kbd>E</kbd><kbd>Q</kbd> trim manual (pinos 1–3, depois tilt)"
      : isJet ? "<kbd>E</kbd><kbd>Q</kbd> trim do bocal (VTS)" : isAir ? "<kbd>A</kbd><kbd>D</kbd> lemes de ar (só viram com acelerador) · sem trim"
      : flyer ? "<kbd>E</kbd><kbd>Q</kbd> compensação do profundor (fica onde deixar)" : isLong ? "<kbd>E</kbd><kbd>Q</kbd> sobe / afunda o eixo da rabeta (à mão): fundo empurra mais, levantado a hélice sai d'água" : isFoil ? "<kbd>E</kbd><kbd>Q</kbd> altura de voo + / − · <kbd>5</kbd> baixa/recolhe os foils (parado)" : V.P.trimMode === "none" ? "sem trim (hélice de eixo sob o casco)" : twin ? "<kbd>E</kbd><kbd>Q</kbd> trim + / − (os dois motores)" : "<kbd>E</kbd><kbd>Q</kbd> trim + / −";
    document.getElementById("help-occ")!.innerHTML = turbine ? "piloto único (habitáculo fechado)" : "<kbd>O</kbd> embarque (só na vaga do píer)";
    document.getElementById("help-ign")!.innerHTML = isBote ? "<kbd>P</kbd> corda (em N) · <kbd>Y</kbd> sistemas (afogador)"
      : isJet ? "<kbd>P</kbd> START/STOP (em N, cordão preso) · segure <kbd>S</kbd> andando: freio iBB (toque: N) · <kbd>Y</kbd> painel (cordão, ECO)"
      : isAir ? "<kbd>P</kbd> partida automática (mistura rica, primer, magnetos) / desliga · <kbd>W</kbd> acelerador de pé · sem ré · <kbd>Y</kbd> magnetos, primer, mistura"
      : isWig ? "<kbd>P</kbd> partida (LANE A/B, bombas, START) / desliga · <kbd>↑</kbd> manete à frente: a ~85 km/h decola · sem ré · <kbd>Y</kbd> centrais e bombas"
      : isPlane ? "<kbd>P</kbd> partida (LANE A/B, bombas, START) / desliga · <kbd>↑</kbd> manete a pleno, a ~95 km/h puxe o manche (<kbd>S</kbd>) para decolar · sem ré · <kbd>Y</kbd> centrais e bombas"
      : turbine ? "<kbd>P</kbd> partida FADEC / corte · <kbd>Y</kbd> painel de partida (manual) · <kbd>J</kbd> GPU (na doca)"
      : isRescue ? "<kbd>P</kbd> liga/desliga os dois motores (em N) · <kbd>Z</kbd>/<kbd>X</kbd> um motor por vez · <kbd>6</kbd> giroflex · <kbd>7</kbd> sirene (wail, yelp, dois tons) · <kbd>B</kbd> buzina · <kbd>Y</kbd> sistemas"
      : isLong ? "<kbd>P</kbd> chave: pré-aquece as velas (luz VELAS) e dá a partida · <kbd>W</kbd> acelera (sem embreagem nem ré: para parar, levante o eixo com <kbd>E</kbd>) · <kbd>Y</kbd> sistemas"
      : isFoil ? "<kbd>P</kbd> HV (pré-carga) + READY / desliga (em N) · baixe os foils (<kbd>5</kbd>) e acelere: decola a ~29 km/h · <kbd>Y</kbd> HV, foils, altura · <kbd>F</kbd> carrega no posto náutico"
      : "<kbd>P</kbd> liga/desliga (em N) · <kbd>N</kbd>+<kbd>W</kbd> neutro · <kbd>J</kbd> jump start · <kbd>Y</kbd> sistemas";
    document.getElementById("help-lights")!.innerHTML = isBote ? "<kbd>L</kbd> lanterna" : isJet || isAir || flyer || isLong ? "sem luzes (uso diurno)" : "<kbd>L</kbd> luzes";
    document.getElementById("help-reset")!.textContent = isFoil ? `píer (bateria HV ${Math.round(START_HV * 100)} %)` : `píer (${START_FUEL[kind]} L)`;
    document.getElementById("h-charge")!.style.display = isBote ? "none" : "";
    const rapFloor = (V.vis as BoatVisual & { floor?: number }).floor ?? 0.02;
    cam.headLocal = isBote ? new Vector3(V.P.seats.helm.x, DINGHY_FLOOR + 1.22, V.P.seats.helm.z + 0.02)
      : isJet ? new Vector3(0, JET_FOOT + 1.2, V.P.seats.helm.z + 0.02)
      : isAir ? new Vector3(0, AIR_FOOT + 1.2, V.P.seats.helm.z + 0.02)
      : isWig ? new Vector3(0, WIG_FLOOR + 1.12, V.P.seats.helm.z + 0.02)
      : isPlane ? new Vector3(V.P.seats.helm.x, AMPH_FLOOR + 1.12, V.P.seats.helm.z + 0.02)
      : kind === "rapida" || turbine || isFoil || isLong || isRescue ? new Vector3(V.P.seats.helm.x, rapFloor + (turbine ? 1.12 : 1.22), V.P.seats.helm.z + 0.02) : new Vector3(0.5, 1.24, -0.06);
    cam.distScale = isBote || isJet ? 0.62 : isAir ? 0.95 : isWig ? 1.4 : isPlane ? 1.7 : kind === "rapida" ? 1.3 : turbine ? 1.45 : isFoil ? 1.45 : isLong ? 1.5 : isRescue ? 1.1 : 1;
    if (cam.mode === "cockpit") { cam.toggle(); hud.setCamera(cam.mode); }
    setCockpitHead(false);
    audio.cylinders = V.P.cylinders;
    tpanel.setOpen(false); spanel.setOpen(false);
    if (V.P.turbine) tpanel.configureTrim(trimOptsFor(V.P));
    document.getElementById("help-anchor")!.style.display = V.P.noAnchor ? "none" : ""; // (airboat: sem âncora)
    document.getElementById("help-horn")!.textContent = isBote || isJet ? "apito" : "buzina"; // bote e moto aquática: apito de bolinha
    spanel.configure({ title: V.P.name, banks: !V.P.electricStart ? 0 : V.boat.systems2 ? 2 : 1,
      keys: !V.P.electricStart || V.P.turbine || V.P.startStop || V.P.aircraft || V.P.efi || V.P.electric ? [] : V.boat.units.length > 1 ? ["IGNIÇÃO BB", "IGNIÇÃO BE"] : ["IGNIÇÃO"],
      levers: isBote ? "tiller" : isLong ? "longtail" : isJet ? "handlebar" : isAir ? "pedal" : flyer ? "throttle" : V.boat.units.length > 1 ? "twin" : "binnacle",
      display: isBote || isLong ? "grey" : isJet || flyer || isFoil ? "glass" : isAir ? "grey" : V.boat.units.length > 1 ? "vfd" : "lcd",
      trim: isAir || flyer || isFoil || isLong ? null : trimOptsFor(V.P), choke: !!V.P.carbureted, bilgePump: V.P.bilge.pumpLph > 0, lights: isBote ? "LANTERNA" : isJet || isAir || flyer || isLong ? "" : "LUZES",
      startStop: !!V.P.startStop, batterySwitch: !V.P.startStop, fuelValve: !V.P.startStop && !V.P.electric, ecoMode: !!V.P.ecoThrottle, horn: isBote || isJet ? "apito" : "buzina",
      annunciators: flyer ? "efi" : isLong ? "diesel" : isAir, aircraft: !!V.P.aircraft, efi: !!V.P.efi, leveler: !!V.P.wing?.leveler, ballast: !!V.P.ballast, cruise: !!V.P.cruise, electric: !!V.P.electric, foil: !!V.P.hydrofoil, rescue: !!V.P.rescue });
    lights = false; input.setLights(false);
    setNavLights(V.vis, false); V.dinghy?.setLantern(false);
    hud.setLights(false, isBote ? "LANTERNA" : "LUZES");
    setRenderLists();
    resetBoat(false);
  };

  /** Reposiciona no píer: barco de pé, ocupantes a bordo, combustível inicial. */
  const resetBoat = (toast = true) => {
    const b = V.boat;
    tube.dock(); // a boia volta amarrada no píer dela, com a pessoa esperando
    para.dock(); // e quem voa de parasail volta à plataforma
    wkb.dock(); // e quem anda de wakeboard volta ao píer dela
    if (driving) stopDriving();
    strapT = 0; moorArmed = true; moorWhere = ""; buoyField.reset(); manualBoat = false;
    if (carOnly) leaveCar(false);
    input.setGear("N"); wakeField.reset(); tubeWake.reset(); wkbWake.reset();
    // largada amarrada na vaga do píer: é onde os passageiros esperam para embarcar
    const bs = berthStartPose(world.pier, V.P);
    b.reset(v3(bs.pos.x, bs.pos.y, bs.pos.z), bs.heading);
    tieToPier(b, world.pier, bs.side); moorWhere = "píer";
    b.repair();
    b.systems.jumper = false; b.systems.jumpCharge = 1; lastJumperOff = b.systems.jumperAutoOff; lastJumperTrips = b.systems.jumperTrips;
    b.systems.gpu = false; lastGpuOff = b.systems.gpuAutoOff;
    for (const bk of b.banks) if (bk.p.hasBattery) bk.batterySoc = START_BATTERY; // bateria(s) a 60 %
    b.engine = "off"; // começa desligado: dê a partida (P)
    for (const x of b.units) { x.key = "off"; x.manualCrank = false; x.testT = 0; }
    b.batterySel = b.params.turbine ? "both" : "ind"; b.bilgeMode = "auto"; b.choke = false; b.systems.fuelValveOpen = true; b.driveMode = "normal";
    if (b.params.carbureted) b.systems.coolantC = 24; // bote carburado: motor frio, pede o afogador
    if (b.params.diesel) { b.systems.coolantC = 24; b.glowT = 0; b.turboS = 0; } // diesel frio: pede o pré-aquecimento das velas
    if (b.params.aircraft) { b.systems.coolantC = 24; b.magnetos = "off"; b.mixture = 1; b.prime = 0; } // motor de avião frio: pede o primer
    if (b.params.efi) { b.systems.coolantC = 24; b.ecuA = b.ecuB = false; b.pump1 = b.pump2 = false; b.fuelPress = 0; } // injeção: tudo desligado
    if (b.params.wing) { b.wingFolded = false; V.vis.snapFold?.(false); b.elevator = 0; b.levelerOn = true; input.resetFlight(); }
    b.coldEngines(); // (turbina parada e fria, N1 = 0)
    b.systems.fuelL = START_FUEL[V.kind];
    if (b.hv) { b.hv.soc = START_HV; b.hv.shore = false; b.hv.motorC = 26; } // (elétrico: HV desligada, foils recolhidos — b.reset)
    for (const bk of b.banks) bk.coolantC = Math.min(bk.coolantC, 60);
    for (const p of [V.pilot, ...Object.values(V.pax)]) p.board(V.vis.root);
    if (V.dinghy) V.dinghy.pilotAboard = true;
    applyOccupants(occIdx, false);
    capsizeWarned = false; lastPin = 0; lastStall = ""; lastRighted = b.righted;
    snap(curPos, curRot); snap(prevPos, prevRot);
    if (toast) hud.showToast(b.hv ? `Reposicionado no píer — bateria HV em ${Math.round(b.hv.soc * 100)} %, foils recolhidos` : `Reposicionado no píer — ${START_FUEL[V.kind]} L no tanque`);
  };

  // ---------------- painel de partida da turbina (Y) ----------------
  const tpanel = new TurbinePanel({
    setFadec: (on) => {
      const tb = V.boat.units[0].turb; if (!tb) return;
      tb.setFadec(on);
      sysToast(on ? "FADEC: a partida é automática (P ou PARTIDA no painel)" : "MANUAL: você aciona cada chave — ninguém protege a turbina (vigie a EGT)");
    },
    setSwitch: (sw, on) => {
      const tb = V.boat.units[0].turb; if (!tb) return;
      // o painel é sempre completo: acionar qualquer chave (menos a MAIN) com o FADEC no comando passa a partida para o MANUAL
      if (tb.fadec && sw !== "master") { tb.setFadec(false); sysToast("Chave acionada: partida MANUAL — o FADEC deixa de proteger (START devolve ao FADEC)"); }
      if (sw === "extPwr") {
        // a chave muda de posição sempre; o efeito depende do cabo, da GPU estável e da MAIN
        const sy = V.boat.systems, powered = !!V.boat.telemetry.turbine?.powered;
        sy.extPwr = on;
        if (on) sysToast(!sy.gpu ? (powered ? "EXT PWR em ON sem a GPU conectada — FALHA (alarme): desligue ou conecte a GPU (J, na doca)" : "EXT PWR em ON — sem GPU e sem barramento: nenhum efeito")
          : !tb.master || V.boat.batterySel === "off" ? "EXT PWR em ON, mas sem MAIN: nenhum efeito (a GPU continua fora do barramento)"
          : !sy.gpuOnline ? "EXT PWR em ON: a GPU entra no barramento quando estabilizar" : "EXT PWR em ON: GPU no barramento");
        return;
      }
      tb.setSwitch(sw, on);
      if (sw === "governor") sysToast(on ? "GOV ligado: o governador limita o N2 a ~104 %" : "GOV DESLIGADO: a manete comanda o combustível direto — sem carga (em N) o N2 dispara e a turbina se desgasta até quebrar (sem corte automático)");
      if (sw === "master") {
        const live = V.boat.batterySel === "both" || (V.boat.batterySel === "bus" && (V.boat.systems.gpuOnline || V.boat.systems.genOn));
        sysToast(!on ? "MAIN desligada: os sistemas eletrônicos saíram do barramento (sem GPU, sem gerador, sem baterias)"
          : V.boat.batterySel === "off" ? "MAIN ligada, mas as baterias estão em OFF: barramento isolado"
          : live ? "MAIN ligada: sistemas eletrônicos energizados" : "MAIN ligada: aguardando fonte (baterias em BUS — conecte a GPU ou ponha em BOTH)");
      }
    },
    // START (redondo): partida automática — devolve o comando ao FADEC se estava no manual
    fadecStart: () => {
      const tb = V.boat.units[0].turb; if (!tb) return;
      if (tb.running || tb.starting) { sysToast(tb.running ? "Turbina já está rodando" : "Partida em andamento"); return; }
      if (!tb.fadec) tb.setFadec(true);
      input.pushAction("ignition");
    },
    // CORTE (redondo): no FADEC corta/aborta; no manual fecha o combustível e solta starter e ignição
    fadecCut: () => {
      const tb = V.boat.units[0].turb; if (!tb) return;
      if (tb.fadec) { if (tb.running || tb.starting) input.pushAction("ignition"); return; }
      tb.setSwitch("fuelValve", false); tb.setSwitch("starter", false); tb.setSwitch("ignition", false);
      sysToast("CORTE: combustível fechado, starter e ignição desligados");
    },
    horn: (on) => { input.panelHorn = on; },
    gpu: () => input.pushAction("jump"),
    setFuelTank: (open) => setFuelValve(open),
    setBattery: (sel) => {
      V.boat.batterySel = sel;
      sysToast(sel === "off" ? "Baterias em OFF: barramento isolado (nem as baterias nem a GPU chegam a ele)"
        : sel === "bus" ? "Baterias em BUS: baterias fora — o barramento fica só com a GPU (EXT PWR) ou o gerador"
        : "Baterias em BOTH: as duas de 12 V em série = 24 V no barramento");
    },
    setLever: (cmd) => input.setPanelLever(0, cmd, 1),
    setTrim: (d) => { input.touchTrim = d; },
    setBilge: (mode) => setBilgeMode(mode),
    close: () => tpanel.setOpen(false),
  });
  // ---------------- painel de sistemas (Y nos barcos a pistão) ----------------
  const setFuelValve = (open: boolean) => {
    V.boat.systems.fuelValveOpen = open;
    sysToast(open ? "Registro do tanque ABERTO" : "Registro do tanque FECHADO — o motor roda até acabar o combustível da linha");
  };
  const setBilgeMode = (mode: "off" | "auto" | "on") => {
    V.boat.bilgeMode = mode;
    sysToast(mode === "auto" ? "Bomba de porão em AUTO (boia)" : mode === "on" ? "Bomba de porão LIGADA (manual)" : "Bomba de porão DESLIGADA — a água no porão não sai");
  };
  /** baixa/recolhe os foils (painel Y ou tecla 5) */
  const doFoils = (down: boolean) => {
    const r = V.boat.setFoils(down);
    sysToast(r === "jammed" ? "Foils: o atuador queimou — os foils não mexem até o reparo (R)"
      : r === "load" ? `Foils: a água está segurando os foils (velocidade ou peso) — o atuador não vence; forçando, ele esquenta e queima. Reduza para ${down ? "baixar" : "recolher"}`
      : r === "power" ? "Foils: sem 12 V os atuadores não mexem" : down ? "Baixando os foils (~12 s) — depois acelere: decola a ~29 km/h" : "Recolhendo os foils (~12 s): modo casco, para água rasa e atracar");
  };
  const spanel = new SystemsPanel({
    setBattery: (sel) => {
      V.boat.batterySel = sel;
      const txt: Record<string, string> = { off: "Chave de baterias em OFF", ind: V.boat.systems2 ? "Baterias em IND.: cada motor no seu banco" : "Bateria LIGADA",
        bb: "Baterias em BB: o banco de bombordo alimenta os dois motores e a casa", be: "Baterias em BE: o banco de boreste alimenta os dois motores e a casa", both: "Baterias em AMBAS: bancos em paralelo" };
      sysToast(txt[sel]);
    },
    setFuelValve,
    setChoke: (on) => { V.boat.choke = on; sysToast(on ? "Afogador PUXADO (partida a frio)" : "Afogador EMPURRADO"); },
    setBilge: setBilgeMode,
    toggleLights: () => input.pushAction("lights"),
    setKey: (i, pos) => {
      const b = V.boat, before = b.units[i]?.key;
      const r = b.setKey(i, pos);
      const name = b.units.length > 1 ? (i === 0 ? " de bombordo" : " de boreste") : "";
      const ss = !!b.params.startStop;
      if (r === "needNeutral") sysToast("Coloque em N para dar partida");
      else if (r === "noLanyard") sysToast("Cordão de segurança SOLTO: prenda o clipe no botão de parada (painel Y) para dar partida");
      else if (r === "noPilot") sysToast("Ninguém no comando — o piloto está na água");
      else if (ss && pos === "off" && before !== "off") sysToast(b.engine === "off" && before === "on" ? "STOP: central desligada" : "STOP: motor desligado");
      else if (ss && pos === "on" && before === "off") sysToast("Central acordada — autoteste…");
      else if (r === "broken") sysToast("Motor avariado: não liga — R leva à oficina do píer");
      else if (pos === "off" && before !== "off") sysToast(`Chave${name} em OFF: ignição desligada`);
      else if (pos === "on" && before === "off") sysToast(b.units[i].testT > 0 ? `Chave${name} em ON — autoteste… segure START para dar partida` : `Chave${name} em ON — sem tensão: nem o autoteste apita`);
    },
    setLever: (i, cmd) => input.setPanelLever(i, cmd, V.boat.units.length),
    setTrim: (d) => { input.touchTrim = d; },
    horn: (on) => { input.panelHorn = on; },
    pullStart: () => { if (V.boat.engine !== "running") input.pushAction("ignition"); },
    // motor de avião (airboat): magnetos, primer e mistura
    setMagnetos: (pos) => {
      const b = V.boat;
      if (pos === "start") {
        if (b.magnetos === "off") b.setMagnetos("both");
        const r = b.setKey(0, "start");
        if (r === "noPilot") sysToast("Ninguém no comando — o piloto está na água");
        else if (r === "broken") sysToast("Motor avariado: não liga — R leva à oficina do píer");
        return;
      }
      if (pos === "release") { b.setKey(0, "on"); if (b.magnetos === "off") b.setMagnetos("both"); return; }
      const was = b.engine;
      b.setMagnetos(pos);
      sysToast(pos === "off" ? (was !== "off" ? "Magnetos em OFF: o motor parou" : "Magnetos desligados")
        : pos === "both" ? "Magnetos em BOTH (os dois)" : `Só o magneto ${pos.toUpperCase()}: o giro cai um pouco (teste de magneto)`);
    },
    prime: () => {
      const b = V.boat;
      if (b.engine !== "off") { sysToast("O primer é só antes da partida (motor parado)"); return; }
      b.primeStroke();
      const n = Math.round(b.prime);
      sysToast(b.flooded ? `Primer: ${n} bombadas — AFOGADO! Gire o arranque com a mistura em CORTE e o pedal todo para limpar, ou espere evaporar`
        : `Primer: ${n} bombada${n === 1 ? "" : "s"}${b.systems.coolantC < 40 ? " (motor frio: 2 a 4)" : " (motor quente: no máximo 1–2)"}`);
    },
    setMixture: (v) => {
      const b = V.boat, was = b.engine;
      b.setMixture(v);
      if (was === "running" && b.engine === "off") sysToast("Mistura em CORTE: o motor apagou (é assim que se desliga um motor de avião)");
    },
    // injeção eletrônica (ekranoplano): centrais e bombas
    setEcu: (lane, on) => {
      const b = V.boat, was = b.engine;
      b.setEcu(lane, on);
      const L = lane.toUpperCase();
      sysToast(!on && was !== "off" && b.engine === "off" ? `LANE ${L} desligada e a outra também: o motor parou`
        : !on && b.engine === "running" ? `LANE ${L} desligada: o motor segue com a outra central (sem redundância)`
        : on ? `LANE ${L} ligada${b.systems.supplyV(2) > 9 ? " — autoteste da central" : " — sem tensão"}` : `LANE ${L} desligada`);
    },
    setBeacon: (on) => {
      V.boat.beacon = on;
      sysToast(on ? (V.boat.telemetry.houseV * 12 / V.boat.telemetry.nominalV > 9.5 ? "GIROFLEX ligado" : "GIROFLEX ligado, mas sem tensão na casa: não acende") : "Giroflex desligado");
    },
    sirenHold: (mode, on) => {
      const b = V.boat;
      if (on) b.sirenHold = mode; else if (b.sirenHold === mode) b.sirenHold = "";
    },
    setSiren: (mode) => {
      V.boat.siren = mode;
      sysToast(mode === "off" ? "Sirene desligada" : `SIRENE: ${mode === "hilo" ? "dois tons" : mode.toUpperCase()}`);
    },
    setHv: (on) => {
      const b = V.boat, hv = b.hv; if (!hv) return;
      if (on && (b.batterySel === "off" || b.systems.supplyV(5) < b.params.electric!.minV12)) { hv.setHv(true); sysToast("Chave HV ligada, mas sem 12 V o BMS não acorda: os contatores não fecham (bateria da casa / jump start, J)"); return; }
      hv.setHv(on);
      sysToast(on ? "HV: pré-carga do inversor… o contator principal fecha em ~1 s (READY liga o motor)" : "HV desligada: contatores abertos (o motor e o DC-DC param)");
    },
    ready: () => input.pushAction("ignition"),
    setFoils: (down) => doFoils(down),
    setFcs: (on) => {
      V.boat.fcsOn = on;
      sysToast(on ? "Computador de voo LIGADO: segura a altura, nivela e inclina nas curvas" : "Computador de voo DESLIGADO: flaps neutros — o barco não voa estável (só para teste)");
    },
    adjustRide: (d) => {
      const H = V.boat.params.hydrofoil; if (!H) return;
      const h = V.boat.setRide(d * H.ride.step);
      sysToast(`Altura de voo: ${h.toFixed(2)} m (quilha sobre a água)`);
    },
    setCruise: (on) => {
      V.boat.setCruise(on);
      sysToast(on ? `CONTROLE DE VELOCIDADE ligado: mantém ${V.boat.cruiseKmh.toFixed(1)} km/h (a manete é o limite — deixe-a à frente)` : "Controle de velocidade desligado: a manete comanda");
    },
    adjustCruise: (d) => {
      const b = V.boat; b.cruiseKmh = Math.min(70, Math.max(5, Math.round((b.cruiseKmh + d) * 2) / 2));
    },
    setBallast: (cmd) => {
      const b = V.boat;
      b.ballastCmd = cmd === "fill" ? 1 : cmd === "drain" ? -1 : 0;
      if (b.ballastCmd !== 0) lastBallastDir = b.ballastCmd;
      sysToast(cmd === "fill" ? "Bombas do lastro ENCHENDO os tanques — o casco afunda e a onda cresce" : cmd === "drain" ? "Bombas do lastro ESVAZIANDO os tanques" : `Bombas do lastro paradas (${(b.ballastFrac * 100).toFixed(0)} %)`);
    },
    setLeveler: (on) => {
      V.boat.levelerOn = on;
      sysToast(on ? "NIVELADOR (LVL) ligado: com o manche lateral solto, os ailerons trazem as asas ao nível" : "NIVELADOR desligado: o avião fica só com a estabilidade dele (entra devagar numa espiral)");
    },
    setFuelPump: (i, on) => {
      const b = V.boat;
      b.setFuelPump(i, on);
      const other = i === 1 ? b.pump2 : b.pump1;
      sysToast(on ? `Bomba de combustível ${i} ligada — a pressão sobe a ~3 bar` : other ? `Bomba ${i} desligada: a outra segura a pressão` : b.engine === "running" ? `Bomba ${i} desligada e nenhuma outra: a pressão vai cair e o motor apagar` : `Bomba ${i} desligada`);
    },
    setLanyard: (on) => {
      if (!V.boat.occupants.some((o) => o.seat === "helm")) { sysToast("O cordão está no pulso do piloto — e ele está na água"); return; }
      const was = V.boat.engine !== "off";
      V.boat.setLanyard(on);
      sysToast(on ? "Cordão de segurança PRESO: pode dar partida" : was ? "Cordão PUXADO: o botão de parada desligou o motor" : "Cordão de segurança solto: a moto não dá partida");
    },
    setEco: (on) => {
      V.boat.driveMode = on ? "eco" : "normal";
      sysToast(on ? `Modo ECO: o gatilho abre só até ${Math.round((V.P.ecoThrottle ?? 1) * 100)} % (consome menos)` : "Modo SPORT: potência total");
    },
    stopEngine: () => { if (V.boat.engine === "running") input.pushAction("ignition"); },
    close: () => spanel.setOpen(false),
  });
  /** Controle de trim do painel do Y para o tipo de embarcação (power trim do popa / das rabetas / da transmissão de
   *  superfície, ou o pino do bote). */
  const trimOptsFor = (P: typeof V.P): TrimOpts | null => {
    const DEGR = 180 / Math.PI;
    if (P.trimMode === "none") return null; // (AR-8 de motor de centro, elétrico, long-tail…: não há trim)
    if (P.trimMode === "manual") return { mode: "pin", label: "PINO", sub: "solte o acelerador · ▲▼ mudam o pino", down: P.trimPins[0] * DEGR, up: P.trimPins[P.trimPins.length - 1] * DEGR, tilt: P.tiltMax * DEGR, pins: P.trimPins.length, drive: "outboard" };
    const drive = P.waterjet ? "jet" : P.turbine ? "surface" : P.kind === "rapida" ? "sterndrive" : "outboard";
    return { mode: "power", label: drive === "outboard" ? "TRIM/TILT" : drive === "jet" ? "VTS" : "TRIM",
      sub: drive === "outboard" ? (P.engines && P.engines.length > 1 ? "os dois motores juntos · segure ▲▼ · no fim do curso, tilt" : "segure ▲▼ · no fim do curso, tilt") : drive === "sterndrive" ? "as duas rabetas juntas" : drive === "jet" ? "trim do bocal do jato (segure ▲▼)" : "imersão da hélice de superfície (segure ▲▼)",
      down: P.trimDown * DEGR, up: P.trimUp * DEGR, tilt: P.tiltMax * DEGR, pins: 0, drive };
  };
  /** Aviso de sistemas/motor: com o painel do Y aberto vai para o display dele; fechado, é o aviso normal do HUD. */
  const sysToast = (msg: string, force = false): void => {
    if (tpanel.isOpen) tpanel.flash(msg);
    else if (spanel.isOpen) spanel.flash(msg);
    else hud.showToast(msg, force);
  };

  // ---------------- menu: escolha do barco com prévia no lago ----------------
  const menu = document.getElementById("menu")!;
  const cards = [...menu.querySelectorAll<HTMLButtonElement>(".pick-b")];
  const showMenu = () => {
    mode = "menu";
    paused = false;
    document.body.classList.add("menu-mode");
    menu.classList.remove("hidden");
    for (const c of cards) c.classList.toggle("sel", c.dataset.kind === V.kind);
    resetBoat(false);
  };
  const startGame = () => {
    mode = "game";
    document.body.classList.remove("menu-mode");
    menu.classList.add("hidden");
    occIdx = 0;
    resetBoat(false);
    cam.resetOrbit();
    if (V.kind === "resgate") hud.showToast("Bote de resgate AR-R atracado na vaga do píer — dois motores de popa com protetor de hélice. P liga os dois; 6 giroflex, 7 sirene, B buzina; o reboque fica no alto do arco (G engata). O combustível não dá até o fim do cânion: abasteça no posto");
    else if (V.kind === "longtail") hud.showToast("Long-tail tailandês AR-T atracado na vaga do píer — turbo diesel de 6 cilindros exposto, sem embreagem nem ré. P: a luz VELAS pré-aquece e a chave dá a partida; W acelera; E/Q sobem e afundam o eixo (levantado = a hélice sai d'água para parar)");
    else if (V.kind === "foil") hud.showToast("Barco elétrico com foils AR-E atracado na vaga do píer, foils recolhidos — O escolhe quantos embarcam (até 12 passageiros), M solta as amarras. P liga a HV e o READY; longe do píer, parado, 5 baixa os foils");
    else hud.showToast(`${V.kind === "bote" ? "Bote de apoio AR-3" : V.kind === "rapida" ? "Lancha rápida AR-9" : V.kind === "turbina" ? "Lancha de turbina AR-10" : V.kind === "jetski" ? "Moto aquática AR-J" : V.kind === "airboat" ? "Lancha pantaneira AR-P" : V.kind === "wig" ? "Ekranoplano AR-W" : V.kind === "anfibio" ? "Anfíbio AR-A" : V.kind === "wake" ? "Lancha de wakeboard AR-8" : "Lancha AR-6"} atracado na vaga do píer — O escolhe quantos embarcam, M solta as amarras. O combustível não dá até o fim do cânion: abasteça no posto`);
  };
  // ---------------- splash: marca, idioma, embarcações e esportes (sobre a cena do lago) ----------------
  const splash = document.getElementById("splash")!;
  const showSplash = () => {
    mode = "menu";
    document.body.classList.add("menu-mode");
    menu.classList.add("hidden");
    splash.classList.remove("hidden");
    resetBoat(false);
  };
  const leaveSplash = () => { splash.classList.add("hidden"); showMenu(); };
  document.getElementById("splash-play")!.addEventListener("click", leaveSplash);
  document.getElementById("splash-ver")!.textContent = BUILD;
  if (LANG === "en") splash.style.backgroundImage = 'url("splash-en.svg")'; // arte com o subtítulo em inglês
  // idioma: português ou inglês (a tradução é uma camada única em platform/i18n.ts; trocar recarrega o jogo)
  for (const b of splash.querySelectorAll<HTMLButtonElement>(".sp-lang button")) {
    const l = b.dataset.lang === "en" ? "en" : "pt";
    b.classList.toggle("sel", l === LANG); b.setAttribute("aria-pressed", String(l === LANG));
    b.addEventListener("click", () => { if (l !== LANG) setLang(l); });
  }
  for (const c of cards) c.addEventListener("click", () => {
    const k = c.dataset.kind as VesselKind;
    if (k !== V.kind) activate(k);
    for (const o of cards) o.classList.toggle("sel", o === c);
  });
  document.getElementById("menu-play")!.addEventListener("click", startGame);
  document.getElementById("h-vessel")!.addEventListener("click", showMenu);

  const handle = (a: Action) => {
    if (mode === "menu") return; // no menu os atalhos do jogo ficam desligados
    const boat = V.boat;
    if (a === "horn") { hornPulse = 0.22; return; } // toque curto (2 toques = 2 cliques/apertos)
    if (a === "unhitch") { uKey(); return; } // U: carro → barco; barco preso: solta a cinta (na água) ou volta ao carro (no seco)
    if (a === "couple") {
      if (!driving && !carOnly) { hud.showToast("I acopla/desacopla a carretinha quando você está no carro"); return; }
      const r = V.rig.toggleCoupling();
      if (r === "uncoupled") hud.showToast("Carretinha desacoplada (apoiada no macaquinho). Para acoplar: encoste a bola do engate de ré e aperte I");
      else if (r === "coupled") hud.showToast("Carretinha acoplada ✓");
      else if (r === "moving") hud.showToast("Pare o carro para acoplar");
      else if (r === "align") hud.showToast("Alinhe o carro com a carretinha para acoplar");
      else hud.showToast(`Encoste mais: a bola do engate está a ${r.far.toFixed(1)} m do acoplador`);
      return;
    }
    if (a === "moor") {
      if (carOnly) { hud.showToast("Você está no carro — K volta ao barco"); return; }
      if (boat.mooringLines.length) { boat.mooringLines = []; buoyField.release(); moorArmed = false; hud.showToast("Amarras soltas — afaste o barco"); moorWhere = ""; }
      else hud.showToast("Para amarrar: entre devagar na vaga do píer (faixa amarela) ou encoste a proa numa poita (P1–P3)");
      return;
    }
    if (a === "fuel") {
      if (!driving) {
        // POSTO NÁUTICO: encostado na vaga do píer de abastecimento, parado (motor ligado = só um aviso; a HV não carrega em READY)
        if (fueling) { fueling = false; if (boat.hv) boat.hv.shore = false; hud.showToast(fuelMsg("Abastecimento interrompido")); return; }
        const dock = fuelDockState(boat, world.fuelPier);
        if (!dock.near) { hud.showToast("Para abastecer: o POSTO NÁUTICO fica a oeste do píer principal (depois da rampa) — ou leve o barco na carretinha até o posto da estrada"); return; }
        if (!dock.ok) { hud.showToast(`Posto náutico: ${dock.why}`); return; }
        if (boat.engine !== "off" && boat.hv) { hud.showToast("Desligue o motor (P) para abastecer"); return; } // (o carregador não carrega em READY)
        if (boat.engine !== "off") hud.showToast("Abastecendo com o motor ligado: risco de vapor de gasolina no porão (o certo é desligar)");
        if (tankFull()) { hud.showToast(boat.hv ? "A bateria HV já está cheia" : "O tanque já está cheio"); return; }
        fueling = true; fuelAtDock = true; fuelAdded = 0;
        hud.showToast(boat.hv ? "Carregando a bateria HV no posto náutico (carregador de 60 kW; o tempo de jogo é acelerado)…" : "Abastecendo no posto náutico…");
        return;
      }
      if (fueling) { fueling = false; if (boat.hv) boat.hv.shore = false; hud.showToast(fuelMsg("Abastecimento interrompido")); return; }
      const bay = fuelBayState(V.rig.carPose(), Math.abs(V.rig.v));
      if (!bay.near) { hud.showToast("Nenhuma bomba aqui — o posto fica no fim da estrada"); return; }
      if (!bay.ok) { hud.showToast(`Bomba: ${bay.why}`); return; }
      if (boat.engine !== "off" && boat.hv) { hud.showToast("Desligue o motor do barco (P) para abastecer"); return; }
      if (boat.engine !== "off") hud.showToast("Abastecendo com o motor ligado: risco de vapor de gasolina (o certo é desligar)");
      if (tankFull()) { hud.showToast(boat.hv ? "A bateria HV já está cheia" : "O tanque já está cheio"); return; }
      fueling = true; fuelAtDock = false; fuelAdded = 0;
      hud.showToast(boat.hv ? "Carregando a bateria HV (carregador do posto)…" : "Abastecendo…");
      return;
    }
    if (a === "occupants" && !(boat.mooringLines.length && moorWhere === "píer")) {
      hud.showToast(driving ? "Com o barco na carretinha não dá para trocar a lotação" : "Embarque e desembarque só no píer: atraque na vaga (as pessoas esperam lá) e aperte O");
      return;
    }
    if (a === "car") {
      if (carOnly) leaveCar();
      else if (driving) hud.showToast("Você já está no veículo");
      else if (boat.mooringLines.length) enterCar();
      else hud.showToast("Para ir ao carro, amarre o barco: vaga do píer ou numa poita");
      return;
    }
    if (carOnly && (a === "ignition" || a === "lights" || a === "occupants" || a === "camera")) { hud.showToast("Você está no carro — K volta ao barco"); return; }
    if (driving && a === "camera") return;
    if (a === "camera") {
      const eq = towedEquip();
      if (camEquip) {
        // no equipamento: 3ª → 1ª → de volta à 3ª do barco
        if (cam.mode === "externa") { cam.toggle(); setRiderHead(true); }
        else camToBoat();
        camLabel();
        return;
      }
      if (cam.mode === "cockpit" && eq) {
        // 1ª do barco → 3ª do equipamento
        cam.toggle(); setCockpitHead(false); camEquip = true; cam.resetOrbit(); camLabel();
        return;
      }
      if (V.pilot.group.parent !== V.vis.root) {
        if (eq) { camEquip = true; cam.resetOrbit(); camLabel(); return; } // (piloto na água: pula a 1ª do barco)
        hud.showToast("O piloto está na água"); return;
      }
      const m = cam.toggle();
      camLabel();
      setCockpitHead(m === "cockpit");
    }
    else if (a === "lights") {
      if (V.kind === "jetski") { sysToast("A moto aquática não tem luzes de navegação (uso só de dia)"); return; }
      if (V.kind === "airboat") { sysToast("A lancha pantaneira não tem luzes de navegação (uso só de dia)"); return; }
      if (V.kind === "wig") { sysToast("O ekranoplano não tem luzes de navegação (uso só de dia)"); return; }
      if (V.kind === "anfibio") { sysToast("O anfíbio não tem luzes de navegação nesta versão (uso só de dia)"); return; }
      lights = input.toggleLights();
      setNavLights(V.vis, lights, boat.telemetry.houseV * 12 / boat.telemetry.nominalV); V.dinghy?.setLantern(lights);
      hud.setLights(lights, V.dinghy ? "LANTERNA" : "LUZES");
    }
    else if (a === "reset") resetBoat();
    else if (a === "wind") applyWind(wind.level + 1);
    else if (a === "tube") {
      // BOIA REBOCADA, PARASAIL ou WAKEBOARD: G engata a corda (devagar, com a popa perto) ou solta — uma atividade por vez
      if (wkb.hooked) {
        const r = wkb.unhook();
        hud.showToast(r === "pier" ? "Corda do wakeboard solta: ela nada de volta para o píer e espera a próxima volta"
          : "Corda do wakeboard solta: ela fica boiando — volte devagar com a popa perto dela e aperte G para engatar de novo");
        return;
      }
      if (!tube.hooked && !para.hooked && !driving && !carOnly && wkb.canHook(V.boat)) {
        wkb.hook(V.boat);
        hud.showToast("Corda do wakeboard engatada! Ela pulou na água com o manete: estique a corda devagar e acelere (~30 km/h) — ela levanta e anda sozinha");
        return;
      }
      if (para.hooked) {
        const r = para.unhook();
        hud.showToast(r === "pier" ? "Corda do parasail solta: a pessoa volta para a plataforma e espera a próxima decolagem"
          : para.state === "air" ? "Corda solta no ar: ela desce de paraquedas até a água — perto do píer, ela nada até ele"
          : "Corda do parasail solta: ela fica boiando — volte devagar com a popa perto dela e aperte G para engatar de novo");
      } else if (!tube.hooked && !driving && !carOnly && para.canHook(V.boat)) {
        para.hook(V.boat);
        hud.showToast("Corda do parasail engatada! Saia DEVAGAR para esticar a corda e acelere (acima de ~25 km/h ela decola da plataforma)");
      } else if (tube.hooked) {
        const r = tube.unhook();
        hud.showToast(r === "pier" ? "Boia desengatada no píer: a pessoa sobe no píer e espera a próxima volta"
          : "Boia desengatada: ela fica boiando — volte devagar com a popa perto dela e aperte G para engatar de novo");
      } else if (driving || carOnly) hud.showToast("A boia é rebocada pelo barco, não pelo carro");
      else if (tube.hook(V.boat)) hud.showToast(tube.rider === "tube" ? "Corda engatada! A pessoa está na boia — saia devagar para esticar a corda, depois acelere"
        : "Corda engatada na boia");
      else if (para.hooked) hud.showToast("Solte a corda do parasail antes de engatar a boia");
      else if (wkb.canHook(V.boat)) hud.showToast("Solte a corda da outra atividade antes");
      else hud.showToast("Para engatar a boia ou o parasail: chegue DEVAGAR com a popa perto da boia ou da plataforma (píeres a leste do píer principal) e aperte G");
    }
    else if (a === "beacon" || a === "siren") {
      if (!boat.params.rescue) { sysToast(a === "beacon" ? "Esta embarcação não tem giroflex" : "Esta embarcação não tem sirene"); return; }
      if (a === "beacon") { boat.beacon = !boat.beacon; sysToast(boat.beacon ? "GIROFLEX ligado" : "Giroflex desligado"); }
      else {
        const order = ["off", "wail", "yelp", "hilo"] as const;
        boat.siren = order[(order.indexOf(boat.siren as typeof order[number]) + 1) % order.length];
        sysToast(boat.siren === "off" ? "Sirene desligada" : `SIRENE: ${boat.siren === "hilo" ? "dois tons" : boat.siren.toUpperCase()}`);
      }
    }
    else if (a === "foils") {
      if (!boat.params.hydrofoil) { sysToast("Esta embarcação não tem foils"); return; }
      doFoils(!boat.foilDown);
    }
    else if (a === "ballast") {
      // LASTRO (lancha de wakeboard): 4 alterna encher → parar → esvaziar → parar
      if (!boat.params.ballast) { sysToast("Esta embarcação não tem tanques de lastro"); return; }
      const f = boat.ballastFrac;
      boat.ballastCmd = boat.ballastCmd !== 0 ? 0 : f < 0.98 && lastBallastDir >= 0 ? 1 : -1;
      if (boat.ballastCmd !== 0) lastBallastDir = boat.ballastCmd;
      else lastBallastDir = -lastBallastDir as -1 | 1;
      sysToast(boat.ballastCmd > 0 ? "Bombas do lastro ENCHENDO os tanques — o casco afunda e a onda cresce" : boat.ballastCmd < 0 ? "Bombas do lastro ESVAZIANDO os tanques" : `Bombas do lastro paradas (${(f * 100).toFixed(0)} %)`);
    }
    else if (a === "powerMult") {
      // MODO DE TESTE: cada * sobe o multiplicador da força (empuxo das embarcações e tração dos carros): ×1 → ×5 → ×1
      const m = Speedboat.powerMult >= 5 ? 1 : Speedboat.powerMult + 1;
      Speedboat.powerMult = TowRig.powerMult = m;
      powerChip.textContent = `FORÇA ×${m}`;
      powerChip.style.display = m > 1 ? "" : "none";
      hud.showToast(m > 1 ? `FORÇA ×${m} (modo de teste): empuxo de todas as embarcações e tração dos carros multiplicados por ${m} — * sobe até ×5 e volta ao normal` : "Força normal (×1)");
    }
    else if (a === "occupants") applyOccupants(occIdx + 1);
    else if (a === "jump" && boat.params.turbine) {
      // AR-10: sem jump start — a partida externa é a GPU da doca (28 V), só com o barco atracado na vaga do píer
      const sys = boat.systems;
      if (!sys.gpu && !docked()) { sysToast("A GPU fica na doca: atraque na vaga do píer (amarrado) para conectar o cabo"); return; }
      sys.gpu = !sys.gpu;
      sysToast(sys.gpu ? `Cabo da GPU conectado: o diesel da GPU está partindo — a luz pisca até ele estabilizar (depois o EXT PWR põe os ${GPU_V} V no barramento)`
        : "Cabo da GPU retirado e recolhido no carretel — o diesel roda mais alguns segundos sem carga e desliga");
    }
    else if (a === "jump") {
      const sys = boat.systems;
      if (!sys.p.hasBattery) { sysToast("O bote não tem bateria — a partida é na corda (P)"); return; }
      sys.jumper = !sys.jumper;
      sysToast(!sys.jumper ? `Jump start desconectado (${sys.jumpAh.toFixed(1)} Ah)`
        : sys.jumpCharge <= 0.005 ? "Jump start conectado, mas está descarregado (0 Ah) — ele recarrega com o motor em cruzeiro"
        : `Jump start conectado: ${sys.jumpAh.toFixed(1)} de ${JUMP_AH} Ah, até ${JUMP_MAX_A} A (~${sys.jumpStartsLeft} partidas) — alimenta partida, âncora, trim e luzes; ao pegar o motor ele é desconectado`);
    }
    else if (a === "turbinePanel") {
      // AR-10: painel de partida da turbina (com os sistemas); os outros barcos: painel de sistemas
      if (boat.params.turbine) tpanel.setOpen(!tpanel.isOpen);
      else spanel.setOpen(!spanel.isOpen);
    }
    else if (a === "debug") hud.toggleDebug();
    else if (a === "help") hud.toggleHelp();
    else if (a === "abandon") {
      // ESPAÇO: todos pulam do barco (de colete); voltam a bordo quando chegarem perto, se ele não estiver virado
      if (driving || carOnly) { hud.showToast("Você está no carro — K volta ao barco"); return; }
      const wasRunning = boat.engine !== "off";
      const r = boat.abandonShip();
      if (r === "empty") { hud.showToast(boat.swimmers.length ? "Todos já estão na água — eles voltam a bordo quando chegarem perto do barco" : "Ninguém a bordo"); return; }
      hud.showToast(r === "passengers" ? "Os passageiros pularam na água (de colete) — Espaço de novo e o piloto pula também; eles voltam a bordo ao chegar perto"
        : boat.capsized ? (V.P.enclosedCockpit ? "O piloto soltou o cinto e saiu da cabine: está na água de colete, a salvo" : "O piloto está na água de colete")
        : `O piloto pulou na água (de colete)!${wasRunning ? " O corta-circuito desligou o motor." : ""} Volta a bordo ao chegar perto do barco`, true);
      return;
    }
    else if (a === "ignition") {
      if (boat.capsized) { hud.showToast(boat.params.rightable ? "Virada: o piloto precisa desvirar a moto primeiro (ele nada até ela) — ou R para recomeçar" : "Barco virado — R para recomeçar"); return; }
      { const tb0 = boat.units[0].turb; if (tb0 && !tb0.fadec && !tb0.running && !tb0.starting) tb0.setFadec(true); } // P = START (FADEC)
      const r = boat.toggleIgnition();
      if (r === "noPilot") { sysToast("Ninguém no comando — o piloto está na água"); return; }
      if (r === "noLanyard") { sysToast("Cordão de segurança SOLTO: prenda o clipe no botão de parada (painel Y) para dar partida"); return; }
      if (r === "broken") { sysToast("Motor avariado: não liga — R leva à oficina do píer"); return; }
      if (r === "pulling") audio.ropePull();
      if (r === "manual") { sysToast("Partida MANUAL: use as chaves do painel de partida (Y) — ou volte ao FADEC nele"); tpanel.setOpen(true); return; }
      if (boat.params.turbine) {
        const tb = boat.telemetry.turbine;
        const tm: Record<string, string> = { stopped: tb && tb.phase === "running" ? "Combustível cortado" : "Partida abortada", starting: "Partida da turbina: arranque girando o gerador de gás…",
          busy: `Turbina ainda girando (N1 ${tb ? tb.n1.toFixed(0) : 0} %) — espere passar de 8 % para nova partida`, needNeutral: "Coloque em N para dar partida", lowBattery: "Bateria descarregada: o arranque não gira — atraque na doca e conecte a GPU (J)",
          noPower: "Sem energia no barramento: MAIN ligada e baterias em BOTH (ou BUS com a GPU da doca, J) — painel Y" };
        if (tm[r]) { sysToast(tm[r]); return; }
      }
      if (boat.hv) {
        const hv = boat.hv;
        const em: Record<string, string> = { stopped: hv.phase === "on" ? "READY desligado (a HV continua ligada; Y desliga a HV)" : "Pré-carga abortada: HV desligada",
          starting: hv.phase === "on" ? "READY: inversor ligado — o acelerador comanda o motor (não há marcha lenta)" : "HV: pré-carga do inversor (contatores)… READY em ~1 s",
          needNeutral: "Coloque em N para o READY", lowBattery: "Bateria de 12 V fraca: o BMS não acorda e a HV não liga — J conecta o jump start", noFuel: "Bateria HV VAZIA — carregue no posto náutico (F) ou R volta ao píer" };
        if (em[r]) { sysToast(em[r]); return; }
      }
      if (boat.params.efi && r === "starting") { sysToast("Partida: LANE A e B ligadas, bombas 1 e 2 (pressão subindo) — autoteste da central e arranque…"); return; }
      if (boat.params.aircraft && r === "starting") { sysToast(`Partida: mistura RICA${boat.prime >= 2 && boat.systems.coolantC < 40 ? ", primer (3 bombadas)" : ""}, magnetos em BOTH — arranque…`); return; }
      const msg: Record<string, string> = { stopped: "Motor desligado", pulling: "Puxando a corda…", starting: boat.params.startStop ? "START: central acordada — autoteste…" : "Chave ligada — autoteste…", busy: "Dando partida…", needNeutral: "Coloque em N para dar partida", noFuel: "Sem combustível — R para voltar ao píer e abastecer", lowBattery: "Bateria descarregada: nem o relé de partida arma — J conecta o jump start", hot: "Motor quente demais — espere esfriar" };
      sysToast(msg[r]);
    }
    else if (a === "pause") { paused = !paused; hud.showToast(paused ? "Pausado" : "Continuando"); }
    else if (a === "waterNext") applyWater(waterPreset + 1);
    else if (a.startsWith("water")) applyWater(Number(a.slice(5)));
  };

  // ---------------- laço: física em passo fixo + render interpolado ----------------
  const idleInput = emptyInput();
  scene.onBeforeRenderObservable.add(() => {
    const dtReal = Math.min(engine.getDeltaTime() / 1000, 0.1);
    fpsSmooth += (1 / Math.max(dtReal, 1e-3) - fpsSmooth) * 0.05;
    // resolução dinâmica: baixa se o FPS cair abaixo de ~40, sobe de volta acima de ~57 (passos de 10 %)
    if ((resT += dtReal) > 1.5 && !paused) {
      const next = fpsSmooth < 40 ? Math.max(dprMin, pixelRatio * 0.9) : fpsSmooth > 57 ? Math.min(dprMax, pixelRatio * 1.1) : pixelRatio;
      if (Math.abs(next - pixelRatio) > 0.01) { pixelRatio = next; engine.setHardwareScalingLevel(1 / pixelRatio); resT = 0; }
      else resT = 1.5;
    }
    for (const a of input.consumeActions()) handle(a);
    const boat = V.boat, vis = V.vis, P = V.P;
    const isBote = V.kind === "bote";

    const vin = mode === "game" && !driving && !carOnly ? input.update(dtReal) : idleInput;
    if (boat.units.length < 2) vin.engineCmd = undefined; // Z/X (empuxo diferencial) só nos barcos de dois motores
    const carCmd = carOnly ? input.drive(dtReal) : null;
    if (!paused && driving) {
      // dirigindo: o veículo puxa a carretinha; o barco vai preso nela (pose fixa no referencial da carretinha)
      acc += dtReal;
      const cmd = input.drive(dtReal);
      let nd = 0;
      while (acc >= PHYSICS_DT && nd++ < MAX_SUBSTEPS) {
        prevPos.copyFrom(curPos); prevRot.copyFrom(curRot);
        water.time += PHYSICS_DT; simTime += PHYSICS_DT;
        V.rig.update(PHYSICS_DT, cmd);
        boat.carriedStep(PHYSICS_DT, cmd.trim, physWater, world);
        const mb = boatOnTrailer.multiply(poseMatrix(V.rig.trailerPose()));
        const sc = new Vector3(), q = new Quaternion(), tr = new Vector3();
        mb.decompose(sc, q, tr);
        const vx = (tr.x - boat.pos.x) / PHYSICS_DT, vz = (tr.z - boat.pos.z) / PHYSICS_DT;
        boat.pos = v3(tr.x, tr.y, tr.z); boat.rot = { x: q.x, y: q.y, z: q.z, w: q.w }; boat.vel = v3(vx, 0, vz); boat.angVel = v3();
        // rebocando: pé do motor arrastando no chão ou barco batendo no veículo → avaria
        boat.carriedDamage(PHYSICS_DT, world, (p) => V.rig.insideCar(p));
        snap(curPos, curRot);
        acc -= PHYSICS_DT;
      }
      if (acc >= PHYSICS_DT) acc = 0; // (mesmo limite de passos da navegação: não tenta alcançar o atraso)
      placeRig();
      // a cinta do guincho anda com a carretinha (âncora no guincho)
      if (boat.winchStrap) boat.winchStrap.anchor = fromFrame(V.trailer.collider.pose, V.trailer.winchLocal);
    } else if (!paused) {
      const tp = performance.now();
      acc += dtReal;
      let n = 0;
      while (acc >= PHYSICS_DT && n < MAX_SUBSTEPS) {
        prevPos.copyFrom(curPos); prevRot.copyFrom(curRot);
        water.time += PHYSICS_DT;
        simTime += PHYSICS_DT;
        wind.update(PHYSICS_DT); world.wind = wind.v;
        if (wind.speed > 0.1) waterVis.windDir.set(wind.v.x / wind.speed, wind.v.z / wind.speed);
        boat.step(PHYSICS_DT, vin, physWater, world);
        buoyField.step(PHYSICS_DT, boat);
        tube.step(PHYSICS_DT, physWater, world); // (a corda empurra o barco no próximo passo, por externalForces)
        tubeWake.updateFrom(PHYSICS_DT, tube.wakeSample(), boat.pos.x, boat.pos.z);
        para.step(PHYSICS_DT, physWater, world);
        wkb.step(PHYSICS_DT, physWater, world, wakeField); // (sente a esteira NOVA do barco: é dela que sai o pulo)
        wkbWake.updateFrom(PHYSICS_DT, wkb.wakeSample(), boat.pos.x, boat.pos.z);
        if (carCmd) V.rig.update(PHYSICS_DT, carCmd);
        wakeField.update(PHYSICS_DT, boat);
        snap(curPos, curRot);
        acc -= PHYSICS_DT;
        n++;
      }
      if (n === MAX_SUBSTEPS) acc = 0;
      if (carOnly) placeRig();
      boat.obstacleDamage((p) => V.rig.insideCar(p)); // barco batendo no carro/caminhonete estacionado
      physMs += (performance.now() - tp - physMs) * 0.05;
    }
    const alpha = paused ? 1 : acc / PHYSICS_DT;
    const rPos = Vector3.Lerp(prevPos, curPos, alpha);
    const rRot = Quaternion.Slerp(prevRot, curRot, alpha);

    // barco visual = estado físico interpolado
    vis.root.position.copyFrom(rPos);
    vis.root.rotationQuaternion = rRot;
    const T = boat.telemetry;
    // tilt/trim por fora (tubo no espelho), direção por dentro (eixo do motor) — mesma ordem da física.
    // (rotation.x/y da Babylon aplica o yaw por fora: com o motor recolhido ele varria o pé para os lados)
    Quaternion.RotationAxisToRef(Vector3.Right(), (T.trimDeg + T.tiltDeg) * Math.PI / 180, qTilt);
    Quaternion.RotationAxisToRef(Vector3.Up(), -T.steerDeg * Math.PI / 180, qSteer);
    // (long-tail: o contrário — o motor inteiro gira na direção POR FORA e o eixo sobe por dentro, como no pivô real)
    for (const dr of drivesOf(vis)) dr.engine.rotationQuaternion = P.longTail ? qSteer.multiply(qTilt) : qTilt.multiply(qSteer); // as rabetas giram juntas (barra de ligação)
    V.vis.setFolded?.(V.boat.wingFolded); // (ekranoplano: a asa anima até a posição da física)
    (V.vis as FoilVisual).updateFoil?.(T); // (hydrofoil: foils, pod e flaps pela telemetria)
    (V.vis as LongtailVisual).updateEngine?.(T, dtReal); // (long-tail: polias, vibração e fumaça do diesel)
    (V.vis as RescueVisual).updateRescue?.(T, performance.now() / 1000); // (resgate: giroflex piscando)
    audio.setSiren(mode === "game" && !T.sunk ? T.rescue?.siren ?? "off" : "off", cam.mode === "cockpit");
    {
      const cb = document.getElementById("h-beacon")!, cs = document.getElementById("h-siren")!;
      cb.classList.toggle("show", mode === "game" && !!T.rescue?.beacon);
      const sOn = mode === "game" && !!T.rescue && T.rescue.siren !== "off";
      cs.classList.toggle("show", sOn);
      if (sOn) { const sv = T.rescue!.siren; const txt = `SIRENE · ${sv === "hilo" ? "DOIS TONS" : sv === "manual" ? "MANUAL" : sv === "airhorn" ? "BUZINA DE AR" : sv.toUpperCase()}`; if (cs.textContent !== txt) cs.textContent = txt; }
    }
    tubeVis.update(tube, performance.now() / 1000);
    if (tube.falls !== tubeFalls) {
      tubeFalls = tube.falls;
      if (tube.lastFall === "barco virou") hud.showToast("O barco virou: quem estava na boia caiu e vai nadando até o barco, junto com os outros");
      else hud.showToast(`A pessoa CAIU da boia (${tube.lastFall === "curva" ? "chicotada na curva" : tube.lastFall === "pulo" ? "aterrissou forte depois do pulo" : "tranco da corda"})! Pare e volte devagar perto dela: ela nada até a boia e sobe`);
    }
    if (tube.rider !== tubeRider) {
      if (tube.rider === "tube" && (tubeRider === "climbing")) hud.showToast("Ela subiu na boia de novo — o passeio continua");
      tubeRider = tube.rider;
    }
    {
      const ch = document.getElementById("h-tube")!;
      const show = !tube.docked || tube.hooked;
      ch.classList.toggle("show", !!show);
      if (show) {
        const st = tube.rider === "tube" ? (tube.airborne ? "NO AR!" : `na boia · ${(Math.hypot(tube.vel.x, tube.vel.z) * 3.6).toFixed(0)} km/h · corda ${tube.tension.toFixed(0)} N`)
          : tube.rider === "water" ? (tube.toBoat ? "nadando até o barco virado" : tube.swimming ? "CAIU · nadando até a boia" : "CAIU · esperando a boia parar") : tube.rider === "climbing" ? "subindo na boia" : "";
        const txt = `BOIA ${tube.hooked ? "ENGATADA" : "SOLTA"}${st ? " · " + st : ""}`;
        if (ch.textContent !== txt) ch.textContent = txt;
        ch.classList.toggle("warn", tube.rider === "water");
      }
    }
    // controle de velocidade: chip enquanto ligado (velocidade escolhida e se a manete está limitando)
    {
      const ch = document.getElementById("h-cruise")!;
      const on = boat.cruiseOn && mode === "game";
      ch.classList.toggle("show", on);
      ch.classList.toggle("warn", on && boat.telemetry.cruiseLimited);
      ch.classList.toggle("steady", on && boat.telemetry.cruiseLimited);
      if (on) {
        const txt = `VELOCIDADE ${boat.cruiseKmh.toFixed(1)} km/h${boat.telemetry.cruiseLimited ? " · MANETE LIMITA" : ""}`;
        if (ch.textContent !== txt) ch.textContent = txt;
      }
    }
    // lastro: chip com a fração e o que as bombas estão fazendo (lido da sim)
    {
      const ch = document.getElementById("h-ballast")!;
      // (v0.78: é um evento — só aparece com as bombas trabalhando; o nível fica no painel Y)
      const has = !!boat.params.ballast && mode === "game" && boat.ballastCmd !== 0;
      ch.classList.toggle("show", has);
      if (has) {
        const f = boat.ballastFrac, L = boat.ballastL.reduce((a, v) => a + v, 0);
        const txt = `LASTRO ${(f * 100).toFixed(0)} % · ${L.toFixed(0)} L${boat.ballastCmd > 0 ? " · enchendo" : boat.ballastCmd < 0 ? " · esvaziando" : ""}`;
        if (ch.textContent !== txt) ch.textContent = txt;
      }
    }
    // wakeboard: visual, avisos e o chip do HUD (tudo lido da sim)
    wkbVis.update(wkb, physWater.getHeight(wkb.pos.x, wkb.pos.z), performance.now() / 1000);
    if (wkb.falls !== wkbFalls) {
      wkbFalls = wkb.falls;
      if (wkb.lastFall === "barco virou") hud.showToast("O barco virou: ela soltou o manete e vai nadando até o barco, junto com os outros");
      else hud.showToast(`Ela CAIU do wakeboard (${wkb.lastFall === "aterrissagem" ? "aterrissou forte" : wkb.lastFall === "manobra" ? "não completou a manobra" : "tranco da corda"})! Volte devagar e passe com a corda perto dela: ela pega o manete e sai de novo`);
    }
    if (wkb.jumps !== wkbJumps) {
      wkbJumps = wkb.jumps;
      if (wkb.lastTrick === "360" || wkb.lastTrick === "backroll") hud.showToast(wkb.lastTrick === "360" ? "PULO na esteira: giro de 360°!" : "PULO na esteira: BACKROLL!");
    }
    if (wkb.state !== wkbState) {
      if (wkb.state === "riding" && wkbState === "rising") hud.showToast("Ela levantou! Mantenha ~30 km/h em linha reta: ela corta a esteira e pula sozinha");
      if (wkb.state === "water" && wkbState === "fallen") hud.showToast("Ela pegou o manete! Acelere de novo para ela sair da água");
      wkbState = wkb.state;
    }
    {
      const ch = document.getElementById("h-wkb")!;
      const show = !wkb.docked;
      ch.classList.toggle("show", show);
      if (show) {
        const st = wkb.state === "air" ? `NO AR · ${(Math.max(0, wkb.pos.y - physWater.getHeight(wkb.pos.x, wkb.pos.z))).toFixed(1)} m` : wkb.state === "riding" ? `em pé · ${(wkb.speed * 3.6).toFixed(0)} km/h · corda ${wkb.tension.toFixed(0)} N`
          : wkb.state === "rising" ? "levantando" : wkb.state === "water" ? "na água segurando o manete" : wkb.state === "fallen" ? (wkb.toBoat ? "nadando até o barco virado" : wkb.swimming ? (wkb.hooked ? "CAIU · nadando até o manete" : "nadando até o píer") : "CAIU · passe a corda perto dela") : "";
        const txt = `WAKEBOARD ${wkb.hooked ? "ENGATADO" : "SOLTO"}${st ? " · " + st : ""} · pulos ${wkb.jumps}`;
        if (ch.textContent !== txt) ch.textContent = txt;
        ch.classList.toggle("warn", wkb.state === "fallen");
      }
    }
    // parasail: visual, avisos e o chip do HUD (tudo lido da sim)
    paraVis.update(para, physWater.getHeight(para.pos.x, para.pos.z), performance.now() / 1000);
    if (para.splashes !== paraSplashes) {
      paraSplashes = para.splashes;
      hud.showToast(para.hooked ? `O parasail CAIU na água (${(-para.lastSplashV).toFixed(1)} m/s)! Acelere forte para ela decolar de novo da água, ou pare e solte a corda (G)`
        : `Ela pousou na água (${(-para.lastSplashV).toFixed(1)} m/s)`);
    }
    if (para.state !== paraState) {
      if (para.state === "air" && paraState !== "air" && para.hooked) hud.showToast("DECOLOU! O parasail está no ar");
      paraState = para.state;
    }
    {
      const ch = document.getElementById("h-para")!;
      const show = !para.docked;
      ch.classList.toggle("show", show);
      if (show) {
        const st = para.state === "air" ? `NO AR · ${para.altitude.toFixed(0)} m · ${(para.airspeed * 3.6).toFixed(0)} km/h · corda ${para.tension.toFixed(0)} N`
          : para.state === "water" ? (para.toBoat ? "nadando até o barco virado" : para.swimming ? "na água · nadando até o píer" : "na água") : "na plataforma";
        const txt = `PARASAIL ${para.hooked ? "ENGATADO" : "SOLTO"} · ${st}`;
        if (ch.textContent !== txt) ch.textContent = txt;
        ch.classList.toggle("warn", para.state === "water");
      }
    }
    V.helm.update(dtReal, T, input.state, P.maxSteerLow * 180 / Math.PI);
    // hydrofoil: E/Q ajustam a altura de voo (um passo a cada 0,3 s segurando)
    if (P.hydrofoil && mode === "game" && !driving) {
      const tr = input.state.trim;
      rideRepT -= dtReal;
      if (Math.abs(tr) > 0.5 && rideRepT <= 0) { rideRepT = 0.3; const h = boat.setRide(Math.sign(tr) * P.hydrofoil.ride.step); hud.showToast(`Altura de voo: ${h.toFixed(2)} m`); }
      if (Math.abs(tr) <= 0.5) rideRepT = 0;
      // contatores da HV: o "clac" ao fechar e ao abrir
      const ph = T.hv?.phase ?? "off";
      if (ph !== lastHvPhase) { if (ph === "on" || lastHvPhase === "on") audio.clunk(ph === "on"); lastHvPhase = ph; }
    }

    // pessoas: sentadas nos bancos, em pé na água com o colete (barco virado) ou em pé no píer esperando
    const persons: [SeatId, Pilot][] = [["helm", V.pilot], ...(Object.entries(V.pax) as [SeatId, Pilot][])];
    let spot = 0;
    for (const [seat, person] of persons) {
      const sw = boat.swimmers.find((s) => s.seat === seat);
      if (sw) person.float(new Vector3(sw.pos.x, sw.pos.y, sw.pos.z), sw.yaw, simTime + (seat.length * 0.7), sw.swim);
      else if (boat.occupants.some((o) => o.seat === seat)) { if (person.group.parent !== vis.root) person.board(vis.root); }
      else if (!boat.capsized) { const w = waitSpots[spot++ % waitSpots.length]; person.stand(new Vector3(w.x, w.y, w.z), w.yaw, simTime + spot * 1.7); }
    }
    const pilotAboard = !boat.swimmers.some((s) => s.seat === "helm");
    if (V.dinghy) V.dinghy.pilotAboard = pilotAboard;
    if (pilotAboard) V.pilot.update(toRootLocal(V.helm.wheelGrip, vis.root), toRootLocal(V.helm.leverGrip, vis.root));
    // (v0.75.2: barco virado / piloto na água NÃO troca a câmera — fica a vista escolhida, inclusive no equipamento.
    //  v0.75.3: a 1ª pessoa é a do PILOTO — com ele na água a câmera vai junto, nos olhos dele)
    if (T.capsized && !capsizeWarned && mode === "game") {
      hud.showToast(V.P.rightable ? "A moto virou! O cordão desligou o motor e todos caíram na água — o piloto nada até ela e a desvira; depois sobem pela popa (P liga de novo)"
        : V.P.enclosedCockpit ? "O barco virou! A turbina apagou; o piloto está preso no cinto, dentro do habitáculo fechado (célula de segurança com ar) — R para recomeçar"
        : "O barco virou! O corta-circuito desligou o motor e todos caíram na água (de colete) — R para recomeçar");
      capsizeWarned = true;
      audio.siren(2); // o alarme da bomba para; duas sirenes de emergência e silêncio
    }

    // manobra da carretinha: guia de alinhamento perto dela; aviso quando o barco está carregado
    const ld = trailerLoadState(boat, V.trailer);
    trailerChip.classList.toggle("show", mode === "game" && (ld.near || ld.loaded || !!boat.winchStrap));
    trailerChip.classList.toggle("ok", ld.loaded || (!!boat.winchStrap && ld.onBunks));
    if (ld.loaded || (boat.winchStrap && ld.onBunks)) trailerChip.textContent = boat.winchStrap ? "NA CARRETINHA ✓ · cinta presa" : "NA CARRETINHA · cinta solta — dê ré com o motor para sair";
    else if (ld.near) {
      const side = Math.abs(ld.lateral) < 0.15 ? "centro" : `${Math.abs(ld.lateral).toFixed(1)} m ${ld.lateral > 0 ? "→ vá p/ direita" : "→ vá p/ esquerda"}`;
      const motorDown = T.tiltDeg < 3 && T.trimDeg < (V.kind !== "bote" ? 9 : 3.5);
      trailerChip.textContent = `CARRETINHA · ${side} · ${Math.abs(ld.angleDeg).toFixed(0)}° · falta ${Math.max(0, ld.bowGap).toFixed(1)} m${motorDown && ld.bowGap < 12 ? " · LEVANTE O MOTOR (E)" : ""}`;
    }
    if (ld.loaded && !trailerDone && mode === "game") {
      trailerDone = true;
      attachWinch(boat, V.trailer);
      hud.showToast(`Barco na carretinha! Desvio ${(Math.abs(ld.lateral) * 100).toFixed(0)} cm, ${Math.abs(ld.angleDeg).toFixed(1)}° — cinta do guincho presa. Pode desligar o motor (P)`);
    }
    // só libera um novo engate depois que o barco SAIR de cima da carretinha (flutuando sobre ela ainda conta)
    if (!ld.overBunks && !boat.winchStrap) trailerDone = false;
    // cinta presa por ~1,5 s com o barco no berço → o comando passa para o veículo
    // (automático só na 1ª vez que a cinta prende; depois de U para o barco, o comando fica no barco)
    if (!driving && !manualBoat && mode === "game" && boat.winchStrap && ld.overBunks) { strapT += dtReal; if (strapT > 1.5) startDriving(); } else if (!driving) strapT = 0;
    // posto: guia para parar ao lado da bomba e abastecimento (com o carro/barco parado; o motor ligado só gera um aviso — a HV não carrega em READY)
    const bay = driving ? fuelBayState(V.rig.carPose(), Math.abs(V.rig.v)) : { near: false, ok: false, pump: null, why: "" };
    if (fueling && boat.hv) {
      // CARGA da bateria HV: o carregador do posto alimenta a HV (o barco em READY desligado); a energia entra em hv.update
      const hv = boat.hv;
      const okNow = fuelAtDock ? !driving && fuelDockState(boat, world.fuelPier).ok : driving && bay.ok;
      if (!okNow || boat.engine !== "off") { fueling = false; hv.shore = false; hud.showToast(fuelMsg("Abastecimento interrompido")); }
      else if (hv.soc >= 0.995) { fueling = false; hv.shore = false; hud.showToast(fuelMsg("Bateria cheia! Carga completa")); }
      else { hv.shore = true; fuelAdded = Math.max(0, fuelAdded + (hv.charging ? -hv.kw * dtReal / 3600 * boat.params.electric!.chargeTimeScale : 0)); }
    } else if (fueling) {
      const sysF = boat.systems, room = sysF.p.tankLiters - sysF.fuelL;
      const okNow = fuelAtDock ? !driving && fuelDockState(boat, world.fuelPier).ok : driving && bay.ok;
      if (!okNow) { fueling = false; hud.showToast(fuelMsg("Abastecimento interrompido")); }
      else if (room <= 0.01) { fueling = false; hud.showToast(`Tanque cheio! +${fuelAdded.toFixed(1)} L — ${sysF.fuelL.toFixed(0)} L no tanque`); }
      else { const d = Math.min(room, FUEL_RATE[V.kind] * dtReal); sysF.fuelL += d; fuelAdded += d; T.fuelL = sysF.fuelL; T.fuelFrac = sysF.fuelFrac; }
    }
    // amarração: na posição certa o barco é amarrado sozinho (vaga do píer: proa e popa; poita: proa)
    if (mode === "game" && !driving && !boat.winchStrap && !boat.capsized) {
      const berth = pierBerthState(boat, world.pier), bst = buoyField.nearest(boat);
      if (!boat.mooringLines.length && moorArmed) {
        if (berth.ok) { tieToPier(boat, world.pier, berth.side); moorWhere = "píer"; hud.showToast("Atracado na vaga do píer: cabos de proa e popa amarrados (M solta)"); }
        else if (bst.ok && bst.buoy) { buoyField.tie(boat, bst.buoy.id); moorWhere = "poita " + bst.buoy.id; hud.showToast(`Amarrado na poita ${bst.buoy.id} pela proa (M solta)`); }
      }
      if (!moorArmed && !boat.mooringLines.length && !berth.near && bst.dist > 6) moorArmed = true;
      if (!(ld.near || ld.loaded || boat.winchStrap)) {
        const moored = boat.mooringLines.length > 0;
        const showB = !moored && moorArmed && berth.near, showP = !moored && moorArmed && bst.dist < 12;
        trailerChip.classList.toggle("show", moored || showB || showP);
        trailerChip.classList.toggle("ok", moored);
        if (moored) trailerChip.textContent = moorWhere === "píer" ? "ATRACADO NA VAGA ✓ · M solta as amarras" : `AMARRADO NA ${moorWhere.toUpperCase()} ✓ · M solta`;
        else if (showB) trailerChip.textContent = `VAGA DO PÍER · ${berth.why || "ok"}`;
        else if (showP && bst.buoy) trailerChip.textContent = `POITA ${bst.buoy.id} · encoste a proa devagar (${bst.dist.toFixed(1)} m)`;
      }
    }
    if (carOnly) {
      // no carro com a carretinha vazia: velocidade e vaga
      const stall = parkedStall(V.rig.carObb(), V.rig.trailerObb(), Math.abs(V.rig.v));
      trailerChip.classList.add("show"); trailerChip.classList.toggle("ok", stall >= 0);
      trailerChip.textContent = !V.rig.coupled ? `CARRETINHA SOLTA · bola a ${V.rig.couplerGap.toFixed(1)} m do acoplador — encoste de ré e aperte I` : stall >= 0 ? `ESTACIONADO NA VAGA ${stall} ✓ · K volta ao barco`
        : `${!smallTow(V.kind) ? "CAMINHONETE" : "CARRO"} (carretinha vazia) · ${(Math.abs(V.rig.v) * 3.6).toFixed(0)} km/h${V.rig.v < -0.05 ? " (ré)" : ""}${V.rig.blocked ? " · BATEU!" : ""} · vagas ao sul do pátio do posto`;
      if (stall >= 0 && stall !== lastStall2) hud.showToast(`Estacionado na vaga ${stall}! O barco continua amarrado (${moorWhere}).`);
      lastStall2 = stall;
    }
    if (driving) {
      trailerChip.classList.add("show", "ok");
      const art = Math.abs(V.rig.articulation) * 180 / Math.PI;
      if (!V.rig.coupled) trailerChip.textContent = `CARRETINHA SOLTA · bola do engate a ${V.rig.couplerGap.toFixed(1)} m do acoplador — encoste de ré e aperte I${V.rig.blocked ? " · BATEU!" : ""}`;
      else trailerChip.textContent = fueling ? `ABASTECENDO · +${fuelAdded.toFixed(1)} L · ${boat.systems.fuelL.toFixed(1)}/${boat.systems.p.tankLiters} L`
        : bay.near ? (bay.ok ? (boat.engine !== "off" ? "BOMBA: desligue o motor do barco (P) e abasteça (F)" : "BOMBA: parado certo — F abastece o barco") : `BOMBA: ${bay.why}`)
        : `${!smallTow(V.kind) ? "CAMINHONETE" : "CARRO"} · ${(Math.abs(V.rig.v) * 3.6).toFixed(0)} km/h${V.rig.v < -0.05 ? " (ré)" : ""} · carretinha ${art.toFixed(0)}°${art > 60 ? " — CANIVETE!" : ""}${V.rig.wheelsInWater ? " · RODAS NA ÁGUA: pare e solte o barco (U)" : ""}${V.rig.blocked ? " · BATEU!" : ""}${T.tiltDeg < 25 && !V.rig.wheelsInWater ? " · LEVANTE O MOTOR (E) — o pé arrasta no chão!" : ""}`;
    }
    // barra de atalhos do momento (teclas + botões tocáveis)
    {
      const K: [string, string, Action | null][] = [];
      if (mode !== "game") { /* menu: sem barra */ }
      else if (driving && bay.ok) K.push(["F", fueling ? "PARAR de abastecer" : "ABASTECER o barco", "fuel"], ["P", T.engine === "running" ? "desligar motor" : "motor desligado ✓", T.engine === "running" ? "ignition" : null], ["W", "sair", null], ["U", "comando ao barco", "unhitch"]);
      else if (driving && !V.rig.coupled) K.push(["W", "frente", null], ["S", "freio / ré", null], ["A D", "direção", null], ["I", "ACOPLAR a carretinha", "couple"], ["U", "voltar ao barco", "unhitch"], ["B", "buzina", "horn"]);
      else if (driving) K.push(["I", "desacoplar carretinha", "couple"], ["W", "frente", null], ["S", "freio / ré", null], ["A D", "direção", null], ["E Q", "motor (tilt)", null], ["P", T.engine === "running" ? "desligar motor" : V.kind === "bote" ? "corda" : "ligar motor", "ignition"], ["U", "COMANDO ao barco", "unhitch"], ["R", "píer", "reset"]);
      else if (T.capsized || boat.swimmers.length) K.push(["R", "recomeçar no píer", "reset"]);
      else if (carOnly) K.push(["W", "frente", null], ["S", "freio / ré", null], ["A D", "direção", null], ["I", V.rig.coupled ? "desacoplar carretinha" : "ACOPLAR carretinha", "couple"], ["U", "VOLTAR ao barco", "unhitch"], ["B", "buzina", "horn"], ["R", "píer", "reset"]);
      else if (boat.mooringLines.length) K.push(["M", "SOLTAR as amarras", "moor"], ...(moorWhere === "píer" ? [["O", "embarque", "occupants"] as [string, string, Action]] : []), ["K", "ir para o carro", "car"], ["P", T.engine === "running" ? "desligar motor" : V.kind === "bote" ? "corda" : "ligar motor", "ignition"], ["C", "câmera", "camera"]);
      else if (boat.winchStrap) K.push(["U", trailerInWater() ? "SOLTAR a cinta" : "comando ao carro", "unhitch"], ["P", T.engine === "running" ? "desligar motor" : V.kind === "bote" ? "corda" : "ligar motor", "ignition"], ["E Q", "motor (tilt)", null]);
      else if (ld.near) K.push(["E", V.kind !== "bote" ? "levantar o motor" : "pino / tilt", null], ["W S", "marcha / acelerar", null], ["A D", "direção", null], ["T", `vento: ${wind.def.key}`, "wind"]);
      else if (T.anchorOut > 0 && !V.P.noAnchor) K.push(["+", "pagar cabo", null], ["−", "recolher âncora", null], ["P", T.engine === "running" ? "desligar motor" : V.kind === "bote" ? "corda" : "ligar motor", "ignition"], ["C", "câmera", "camera"]);
      else K.push(["T", `vento: ${wind.def.key}`, "wind"], ["P", V.kind === "bote" ? "corda (partida)" : "liga/desliga", "ignition"], ...(V.P.noAnchor ? [] : [["+ −", "âncora", null] as [string, string, Action | null]]), ["C", "câmera", "camera"], ["H", "ajuda", "help"]);
      // boia rebocada: G aparece engatada ou com a popa perto dela
      if (mode === "game" && !driving && !carOnly && (tube.hooked || tube.canHook(boat))) K.unshift(["G", tube.hooked ? "SOLTAR a boia" : "ENGATAR a boia", "tube"]);
      else if (mode === "game" && !driving && !carOnly && (para.hooked || para.canHook(boat))) K.unshift(["G", para.hooked ? "SOLTAR o parasail" : "ENGATAR o parasail", "tube"]);
      else if (mode === "game" && !driving && !carOnly && (wkb.hooked || wkb.canHook(boat))) K.unshift(["G", wkb.hooked ? "SOLTAR o wakeboard" : "ENGATAR o wakeboard", "tube"]);
      // posto náutico: F abastece encostado na vaga do píer de abastecimento
      if (mode === "game" && !driving && !carOnly && fuelDockState(boat, world.fuelPier).near) K.unshift(["F", fueling ? "PARAR de abastecer" : "ABASTECER (posto náutico)", "fuel"]);
      // bateria zerada (lancha): botão para conectar o booster de partida
      if (mode === "game" && !T.capsized && !driving && !carOnly) K.unshift(["Y", boat.params.turbine ? (tpanel.isOpen ? "fechar painel" : "painel de partida") : spanel.isOpen ? "fechar sistemas" : "sistemas", "turbinePanel"]);
      if (mode === "game" && boat.params.turbine && !T.capsized && !driving && !carOnly && (T.gpu || (docked() && T.engine !== "running")))
        K.unshift(["J", T.gpu ? "desconectar GPU" : "conectar GPU (doca)", "jump"]);
      else if (mode === "game" && !boat.params.turbine && boat.systems.p.hasBattery && !T.capsized && !driving && !carOnly && (T.jumper || T.engine !== "running" || T.batterySoc < 0.3))
        K.unshift(["J", T.jumper ? `desconectar jump start (${(T.jumpCharge * JUMP_AH).toFixed(1)} Ah)` : `${T.batterySoc < 0.08 ? "CONECTAR" : "conectar"} jump start (${(T.jumpCharge * JUMP_AH).toFixed(1)} Ah)`, "jump"]);
      const key = K.map((k) => k[0] + k[1]).join("|");
      if (key !== ctxKey) {
        ctxKey = key;
        fitCtxBar(); // não invadir os relógios (o HUD muda de largura conforme o barco)
        ctxBar.innerHTML = K.map(([k, label, act]) => `<button class="ctx${act === "unhitch" || act === "moor" || act === "car" || (act === "jump" && !T.jumper && T.batterySoc < 0.08) || (act === "couple" && !V.rig.coupled) ? " hot" : ""}"${act ? ` data-a="${act}"` : " disabled"}>${k.split(" ").map((x) => `<kbd>${x}</kbd>`).join("")} ${label}</button>`).join("");
      }
    }
    if (T.damageCount !== lastDamage) { if (mode === "game") sysToast(T.damageEvent + (T.engineDamage >= 0.95 ? " — MOTOR QUEBRADO" : "")); lastDamage = T.damageCount; }
    for (const e of boat.units[0].turb?.drainEvents() ?? []) {
      const tb = T.turbine;
      if (!tb) continue;
      if (e === "lightoff") audio.lightOff();
      const tmsg: Partial<Record<string, string>> = {
        ignition: `N1 ${tb.n1.toFixed(0)} %: ignição e combustível abertos (velas estalando)…`,
        lightoff: "Acendeu (light-off): a EGT sobe e o gerador de gás acelera",
        starterOff: `N1 ${tb.n1.toFixed(0)} %: autossustentável — arranque e ignição desligados`,
        idle: `Marcha lenta: N1 ${tb.n1.toFixed(0)} %, EGT ${tb.egt.toFixed(0)} °C, óleo ${tb.oilPsi.toFixed(0)} psi — engate e acelere`,
        hotStart: `PARTIDA QUENTE: EGT ${tb.egt.toFixed(0)} °C (limite ${V.P.turbine!.egtStartLimit}) — combustível cortado. Arranque lento (bateria fraca): espere o N1 cair e tente de novo, de preferência com a GPU da doca (J, atracado)`,
        hungStart: `Partida pendurada: o arranque não levou o N1 a ${V.P.turbine!.lightOffN1} % (bateria fraca) — atraque e conecte a GPU da doca (J)`,
        noLightOff: "Não acendeu: sem combustível chegando — abasteça no posto",
        flameout: "A turbina apagou (flameout): desacelerando",
        shutdown: "Combustível cortado: a turbina desacelera (spool-down ~40 s)",
        overtemp: `SOBRETEMPERATURA: EGT ${tb.egt.toFixed(0)} °C (limite ${V.P.turbine!.egtStartLimit}) — corte o COMBUSTÍVEL! No manual nada protege: a turbina desgasta`,
        wetStart: "Partida MOLHADA: o combustível acumulado na câmara queimou de uma vez (labareda) — abra o combustível só com a ignição ligada e N1 em 12 %",
        starterOverspeed: "Starter ainda ligado acima de 60 % N1 — desligue: no manual ninguém corta, e ele esquenta rápido",
        n2Over: "N2 em SOBREVELOCIDADE (> 106 %): a turbina livre está se DESGASTANDO — reduza a potência ou ligue o GOV antes que ela quebre",
        earlyFuel: `Combustível aberto CEDO (acendeu com N1 em ${tb.n1.toFixed(0)} %): pouco ar para o combustível — a EGT dispara (partida quente)`,
        starterHot: "STARTER SUPERAQUECIDO: mais de 40 s ligado — o térmico desarmou; espere ~60 s para usar de novo",
        starterLocked: "Starter ainda quente (térmico desarmado) — aguarde esfriar",
        seized: "TURBINA DESTRUÍDA (sobretemperatura do escape ou do óleo): travou. R leva à oficina do píer (reparo)",
        oilHot: `ÓLEO QUENTE: ${tb.oilC.toFixed(0)} °C — a turbina NÃO corta sozinha. Sem água no trocador (tomada fora d'água?) ela esquenta: reduza ou corte`,
        oilDamage: `ÓLEO ACIMA DE ${V.P.turbine!.oilRedC} °C: os mancais estão se desgastando — corte a turbina (P / CORTE) antes que ela trave`,
      };
      if (mode === "game" && tmsg[e]) sysToast(tmsg[e]!);
    }
    const AERO_FAIL: Record<string, string> = {
      flooded: "Não pegou: motor AFOGADO pelo primer — gire o arranque com a mistura em CORTE e o pedal todo para limpar (ou espere evaporar)",
      lean: "Não pegou: mistura pobre — ponha a mistura em RICA para a partida",
      prime: "Não pegou: motor frio sem primer — dê 2 a 4 bombadas no primer (Y) e tente de novo",
      magnetos: "Não pegou: magnetos em OFF",
      ecu: "Não pegou: as duas centrais de injeção (LANE A e B) estão desligadas — painel Y",
      pumps: "Não pegou: sem pressão de combustível — ligue uma bomba (BOMBA 1 ou 2, painel Y) e espere ~1 s",
    };
    if (T.startFail && T.startFail !== lastStartFail && AERO_FAIL[T.startFail]) sysToast(AERO_FAIL[T.startFail]);
    else if (T.startFail && T.startFail !== lastStartFail) sysToast(T.startFail === "fuel" ? "O motor gira mas não pega: sem combustível — abasteça no posto" : T.startFail === "pull" ? "Não pegou — puxe de novo (P)" : T.startFail === "dead" ? "Só estalou: bateria sem força para girar o arranque" : "Não pegou: o arranque girou fraco (bateria baixa)");
    lastStartFail = T.startFail;
    // âncora: avisos nas mudanças de estado
    if (T.anchorState !== lastAnchorState && mode === "game") {
      const st = T.anchorState;
      if (st === "no fundo" && lastAnchorState === "descendo") hud.showToast(`Âncora no fundo a ${T.anchorDepth.toFixed(1)} m — pague cabo (+) até ~5× a profundidade (${(T.anchorDepth * 5).toFixed(0)} m) e dê ré devagar para unhar`);
      else if (st === "segurando" && lastAnchorState !== "garrando") hud.showToast(`Âncora unhada e segurando: ${T.anchorOut.toFixed(1)} m de cabo (${T.anchorScope.toFixed(1)}:1)`);
      else if (st === "garrando") hud.showToast("A âncora está garrando (arando o fundo) — pague mais cabo (+) ou alivie o motor");
      else if (st === "recolhida" && lastAnchorState === "subindo") hud.showToast("Âncora recolhida na proa");
      lastAnchorState = st;
    }
    if (T.bilgeAlarm && !lastBilgeAlarm && mode === "game") sysToast(T.bilgePump ? `Bomba de porão ligada: entrando ${T.bilgeInflowLps.toFixed(1)} L/s — ${T.bilgeInflowLps > T.bilgeFlowLps ? "a bomba não vence, volte ao píer!" : "a bomba dá conta"}` : `Água no porão: ${T.bilgeL.toFixed(0)} L`);
    lastBilgeAlarm = T.bilgeAlarm;
    // AR-10 manual: EXT PWR em ON sem a GPU conectada com o barco energizado — falha (alarme + EXT PWR vermelho)
    if (T.extPwrFault && !lastExtFault && mode === "game") sysToast("FALHA EXT PWR: chave em ON sem a GPU conectada — desligue o EXT PWR ou conecte a GPU (J, na doca)", true);
    lastExtFault = T.extPwrFault;
    if (boat.righted !== lastRighted) { if (mode === "game" && boat.righted > lastRighted) hud.showToast("Moto desvirada! Subam pela plataforma de popa"); lastRighted = boat.righted; capsizeWarned = false; }
    if (boat.reboarded !== lastReboarded) {
      if (mode === "game" && boat.reboarded > lastReboarded) hud.showToast(boat.swimmers.length ? `Voltou a bordo — ainda ${boat.swimmers.length} na água` : "Todos de volta a bordo");
      lastReboarded = boat.reboarded;
    }
    if (T.swamped && !lastSwamped && mode === "game" && !T.sunk) hud.showToast(`Barco ALAGADO: ${T.bilgeL.toFixed(0)} L dentro e a borda na linha d'água — inavegável; se entrar mais água ele afunda`);
    lastSwamped = T.swamped;
    if (T.sunk && !lastSunk && mode === "game") hud.showToast(`O barco AFUNDOU com ${T.bilgeL.toFixed(0)} L de água dentro — todos na água de colete. R para recomeçar`, true);
    // afundou: silêncio total e sem alertas na tela (combustível, bateria… já não importam); R volta tudo
    if (T.sunk !== lastSunk) { audio.silenceAll(T.sunk); hud.setQuiet(T.sunk); }
    lastSunk = T.sunk;
    if (boat.systems.jumperTrips !== lastJumperTrips) { if (mode === "game") sysToast(`Proteção do jump start desarmou: mais de ${JUMP_MAX_A} A (ex.: partida + molinete juntos) — J para religar`); lastJumperTrips = boat.systems.jumperTrips; }
    if (boat.systems.gpu && !docked()) { boat.systems.gpu = false; if (mode === "game") sysToast("GPU desconectada: o cabo foi solto ao sair da doca"); }
    if (T.gpuState !== lastGpuState) {
      if (T.gpuState === "online" && mode === "game") sysToast(boat.units[0].turb?.fadec ? `GPU estável (1500 rpm) — FADEC fechou o EXT PWR: ${GPU_V} V no barramento. Pode dar a partida`
        : `GPU estável (1500 rpm) — feche o EXT PWR no painel (Y) para pôr os ${GPU_V} V no barramento`);
      lastGpuState = T.gpuState;
    }
    if (boat.systems.gpuAutoOff !== lastGpuOff) { if (mode === "game") sysToast("Turbina em marcha lenta — FADEC abriu o EXT PWR: a GPU saiu do barramento (o gerador assume). J recolhe o cabo"); lastGpuOff = boat.systems.gpuAutoOff; }
    {
      // cabo da GPU até a tomada do costado do lado do píer (AR-10)
      let socket: Vector3 | null = null;
      if (boat.systems.gpu && V.P.turbine) {
        const toCart = rotInvXZ(gpuCart.root.position.x - boat.pos.x, gpuCart.root.position.z - boat.pos.z);
        const p = boat.toWorld(v3(Math.sign(toCart) * (V.P.beam / 2 - 0.02), 0.4, -2.8));
        socket = new Vector3(p.x, p.y, p.z);
      }
      const isTurb = !!V.P.turbine;
      gpuCart.root.setEnabled(isTurb); gpuCrew.group.setEnabled(isTurb);
      gpuCart.update(socket, isTurb ? T.gpuState : "off", socket ? new Vector3(berthB.edgeX + 0.03, berthB.deckY + 0.03, socket.z) : undefined);
      if (isTurb) {
        // o assistente olha para a lancha; com a GPU ligando/ligada, vira para o painel do carrinho
        gpuCrew.stand(gpuCrewSpot, T.gpuState !== "off" ? Math.PI : Math.PI / 2, simTime);
      }
      const cpos = scene.activeCamera?.globalPosition ?? Vector3.Zero();
      audio.updateGpu(isTurb ? T.gpuState : "off", T.gpuT, Vector3.Distance(cpos, gpuCart.root.position), cam.mode === "cockpit", T.gpuKw);
      gpuCart.updateDiesel(isTurb ? T.gpuState : "off", T.gpuT, T.gpuKw, paused ? 0 : dtReal);
      tpanel.update(T, exhaustFx.fireRate > 5);
      { const ec = vin.engineCmd, cm = ec && ec.length ? ec : [{ gear: vin.gear, throttle: vin.throttle, neutral: !!vin.neutralThrottle }];
        const trimSt = { deg: T.trimDeg, tilt: T.tiltDeg, pin: T.trimPin, blocked: T.tiltBlocked, relay: T.trimRelay };
        tpanel.updateLevers(cm, trimSt); spanel.updateLevers(cm.length >= boat.units.length ? cm : [cm[0], cm[0]], trimSt); }
      spanel.update(T, lights);
    }
    if (boat.systems.jumperAutoOff !== lastJumperOff) { if (mode === "game") sysToast(`O motor pegou — jump start desconectado (carga ${Math.round(T.jumpCharge * 100)} %, recarrega em cruzeiro)`); lastJumperOff = boat.systems.jumperAutoOff; }
    if (T.trimRelay && !trimRelayWarned && mode === "game") { sysToast("Trim sem força: bateria zerada — só o relé estala (J conecta o jump start)"); trimRelayWarned = true; }
    if (!T.trimRelay && input.state.trim === 0) trimRelayWarned = false;
    if (T.neutralRev && !neutralRevWarned && mode === "game") sysToast("Acelerando em neutro: o giro sobe sem engatar (sem limite em N — cuidado com o corte de giro)");
    neutralRevWarned = T.neutralRev;
    if (T.lowFuel && !lowFuelWarned && T.engine === "running" && mode === "game") { sysToast(`Combustível na reserva: ${T.fuelL.toFixed(1)} L`); lowFuelWarned = true; }
    if (!T.lowFuel) lowFuelWarned = false;
    if (T.stall && T.stall !== lastStall && (T.stall === "magnetos" || T.stall === "mixture")) sysToast(T.stall === "magnetos" ? "O motor parou: magnetos em OFF" : "O motor apagou: mistura em CORTE");
    else if (T.stall && T.stall !== lastStall && (T.stall === "ecu" || T.stall === "fuelpress")) sysToast(T.stall === "ecu" ? "O motor parou: as duas centrais de injeção desligadas" : "O motor apagou: sem pressão de combustível (bombas desligadas?)");
    else if (T.stall && T.stall !== lastStall && T.stall !== "capsize" && T.stall !== "broken" && T.stall !== "lanyard") sysToast(T.stall === "fuel" ? (T.fuelValveOpen ? "O motor morreu: acabou o combustível" : "O motor morreu: registro do tanque FECHADO (Y abre)") : T.stall === "flooded" ? "O motor AFOGOU: afogador puxado com o motor quente — empurre o afogador (Y) e puxe a corda de novo" : "O motor desligou: superaquecimento");
    lastStall = T.stall;
    // partida pelo P com dois motores: um pegou, o outro espera ele estabilizar na lenta antes do arranque
    if (boat.units.length > 1) {
      const nRun = boat.units.filter((u) => u.engine === "running").length;
      if (nRun > lastRunCount && boat.units.some((u) => u.engine === "cranking") && mode === "game") {
        const on = boat.units.findIndex((u) => u.engine === "running" && u.runT < 1);
        if (on >= 0) sysToast(`Motor ${on === 0 ? "de bombordo" : "de boreste"} ligado — estabilizando na lenta; em seguida a partida no ${on === 0 ? "de boreste" : "de bombordo"}`);
      }
      lastRunCount = nRun;
    }
    if ((hoursSaveT += dtReal) > 10) { hoursSaveT = 0; try { localStorage.setItem(V.hoursKey, String(boat.systems.engineHours)); } catch { /* sem storage */ } }
    // hélice: velocidade visual PROPORCIONAL ao RPM real (escala fixa de 0,12). A rotação real (até ~48 voltas/s)
    // daria efeito estroboscópico a 60 FPS (a hélice pareceria parada ou girando ao contrário).
    drivesOf(vis).forEach((dr, i) => {
      const pr = T.propRpms?.[i] ?? T.propRpm;
      if (!paused) dr.propeller.rotation.z += (pr / 60) * PROP_VISUAL_SCALE * 2 * Math.PI * dtReal * (i === 0 ? 1 : -1); // hélices contrarrotativas
      dr.propBlur.alpha = Math.min(0.3, Math.max(0, (Math.abs(pr) - 1200) / 4000));
    });
    for (const b of buoys) b.position.y = water.getHeight(b.position.x, b.position.z) - 0.05;
    moorVis.buoys.forEach((m, i) => { const bb = buoyField.buoys[i]; m.position.set(bb.x, water.getHeight(bb.x, bb.z) + (bb.kind === "mooring" ? 0.08 : 0.3), bb.z); });
    // chegada ao fim do cânion (largada)
    if (mode === "game" && !driving && !carOnly) {
      const dEnd = Math.hypot(boat.pos.x - CANYON_END.x, boat.pos.z - CANYON_END.z);
      if (START_GATE && dEnd < 30 && !reachedEnd) { reachedEnd = true; hud.showToast("EM BREVE: o jogo começa aqui — em breve vamos lançar as atualizações com as novas áreas!", true); }
      if (dEnd > 60) reachedEnd = false;
    }
    ropes.update(boat);
    V.gear.update(boat, simTime, mode === "game", physWater);
    // câmera embaixo d'água: neblina verde-azulada densa, céu escondido, superfície vista por baixo, som abafado
    {
      const cp = cam.cam.position;
      const under = cp.y < physWater.getHeight(cp.x, cp.z) - 0.03;
      if (under !== underwater) {
        underwater = under;
        waterVis.under = under;
        skybox.setEnabled(!under);
        scene.fogColor = under ? UNDER_FOG : AIR_FOG;
        scene.clearColor = under ? new Color4(UNDER_FOG.r, UNDER_FOG.g, UNDER_FOG.b, 1) : new Color4(AIR_FOG.r, AIR_FOG.g, AIR_FOG.b, 1);
        waterVis.fogColor = under ? UNDER_FOG : AIR_FOG;
        underOverlay.classList.toggle("on", under);
        audio.setUnderwater(under);
      }
      // a densidade cresce com a profundidade (menos luz)
      if (under) {
        const depthCam = physWater.getHeight(cp.x, cp.z) - cp.y;
        scene.fogDensity = 0.07 + 0.01 * depthCam;
        waterVis.fogDensity = scene.fogDensity;
      } else if (scene.fogDensity !== AIR_FOG_DENSITY) { scene.fogDensity = AIR_FOG_DENSITY; waterVis.fogDensity = AIR_FOG_DENSITY; }
    }

    if (mode === "menu") cam.spin(dtReal, 0.22, 0.12); // prévia: câmera girando devagar em volta do barco
    cam.distScale = (V.kind === "bote" || V.kind === "jetski" ? 0.62 : V.kind === "airboat" ? 0.95 : V.kind === "wig" ? 1.4 : V.kind === "anfibio" ? 1.7 : V.kind === "rapida" ? 1.3 : V.kind === "turbina" ? 1.45 : 1) * (driving ? 1.35 : 1);
    if (carOnly || (driving && !V.rig.coupled)) {
      // câmera segue o veículo (no carro sem o barco ou com a carretinha solta)
      const cp = V.rig.carPose();
      cam.distScale = V.kind === "turbina" ? 1.6 : V.kind === "rapida" ? 1.45 : V.kind === "lancha" ? 1.25 : 1.0;
      cam.update(dtReal, new Vector3(cp.x, cp.y, cp.z), Quaternion.FromEulerAngles(cp.pitch, cp.yaw, 0), Math.abs(V.rig.v));
    } else if (camEquip && towedEquip()) {
      // câmera no equipamento: atrás dele olhando para o barco (3ª) ou nos olhos de quem vai nele (1ª)
      const eq = towedEquip();
      const tp = boat.toWorld(TowTube.towLocal(boat));
      if (eq === "tube" && cam.mode === "cockpit" && tube.rider !== "tube") {
        // 1ª pessoa = a pessoa (caiu na água, subindo ou no píer), não a boia
        const rp = tube.riderPos, up = tube.rider === "pier" ? 1.6 : tube.rider === "climbing" ? 0.5 : 0.3;
        cam.update(dtReal, new Vector3(rp.x, rp.y + up, rp.z), Quaternion.FromEulerAngles(0, tube.riderYaw, 0), 0, Vector3.Zero());
      } else if (eq === "tube") {
        cam.distScale = 0.55;
        cam.update(dtReal, new Vector3(tube.pos.x, tube.pos.y, tube.pos.z), Quaternion.FromEulerAngles(0, tube.yaw, tube.bank), Math.hypot(tube.vel.x, tube.vel.z), new Vector3(0, 0.95, -0.12));
      } else if (eq === "wake") {
        // wakeboard: 3ª atrás dela olhando o barco; 1ª nos olhos dela (em pé, ou na água)
        cam.distScale = 0.6;
        const dx = tp.x - wkb.pos.x, dz = tp.z - wkb.pos.z, yaw = Math.atan2(dx, dz);
        const up = wkb.state === "water" || wkb.state === "fallen" ? 0.35 : 1.62;
        if (cam.mode === "cockpit") cam.update(dtReal, new Vector3(wkb.pos.x, wkb.pos.y + up, wkb.pos.z), Quaternion.FromEulerAngles(0, yaw, 0), 0, Vector3.Zero());
        else cam.update(dtReal, new Vector3(wkb.pos.x, wkb.pos.y, wkb.pos.z), Quaternion.FromEulerAngles(0, yaw, 0), wkb.speed, new Vector3(0, 1.6, 0));
      } else {
        cam.distScale = 0.9;
        const dx = tp.x - para.pos.x, dz = tp.z - para.pos.z, dy = para.pos.y - tp.y;
        const yaw = Math.atan2(dx, dz), pitch = cam.mode === "cockpit" ? Math.atan2(dy, Math.hypot(dx, dz)) * 0.7 : 0;
        cam.update(dtReal, new Vector3(para.pos.x, para.pos.y, para.pos.z), Quaternion.FromEulerAngles(pitch, yaw, 0), Math.hypot(para.vel.x, para.vel.z), new Vector3(0, 0.62, 0.05));
      }
    } else {
      if (camEquip) camToBoat(); // a corda foi solta: volta para o barco
      // 3ª pessoa: referência no barco; 1ª pessoa: no PILOTO — se ele está na água, a câmera vai com ele
      const swHelm = cam.mode === "cockpit" ? boat.swimmers.find((s) => s.seat === "helm") : undefined;
      if (swHelm) cam.update(dtReal, new Vector3(swHelm.pos.x, swHelm.pos.y + 0.32, swHelm.pos.z), Quaternion.FromEulerAngles(0, swHelm.yaw, 0), 0, Vector3.Zero());
      else cam.update(dtReal, rPos, rRot, Math.hypot(boat.vel.x, boat.vel.z));
    }
    fx.water = physWater; // as partículas param na mesma superfície da física (com a esteira)
    if (!paused) fx.update(dtReal, boat, water);
    exhaustFx.update(dtReal, vis.exhausts, T.turbine, boat.vel, paused);
    waterVis.update(water, cam.cam, engine.getRenderWidth(), engine.getRenderHeight());
    if (cfg.quality.shadows > 0) sun.position = rPos.add(sunDir.scale(150));

    // esguichos de refrigeração (um por motor que tem): bico no capô, jato para fora (±X local do motor, levemente para
    // trás e para baixo). Sem água na entrada do pé = sem esguicho. Não têm: os V8 de centro (AR-9, a água sai com o
    // escape), a turbina, os motores de avião, o elétrico e o long-tail
    const tts = telltalesOf(V);
    for (let k = 0; k < 2; k++) {
      const tt = tts[k];
      if (!tt) { fx.updateTelltale(Vector3.Zero(), Vector3.Up(), 0, Vector3.Zero(), false, k); continue; }
      const ew = drivesOf(vis)[tt.drive]?.engine.getWorldMatrix() ?? vis.engine.getWorldMatrix();
      const run = (T.engines?.[tt.drive] ?? T.engine) === "running";
      fx.updateTelltale(tt.node.getAbsolutePosition().clone(), Vector3.TransformNormal(new Vector3(tt.side, -0.15, -0.35), ew), T.rpms?.[tt.drive] ?? T.rpm, new Vector3(boat.vel.x, boat.vel.y, boat.vel.z), run && T.intakeSubmerged, k);
    }
    if (T.tiltBlocked && !tiltWarned) { sysToast(isBote ? "A hélice está empurrando o motor contra o pino — reduza para a lenta ou N para mudar a posição" : "Tilt bloqueado: o empuxo da hélice segura o motor — reduza a rotação"); tiltWarned = true; }
    if (isBote && T.trimPin !== lastPin) { if (lastPin > 0) sysToast(T.trimPin > P.trimPins.length ? "Motor levantado (tilt) e travado" : `Motor no pino ${T.trimPin} de ${P.trimPins.length} (${(P.trimPins[T.trimPin - 1] * 180 / Math.PI).toFixed(0)}°)`); lastPin = T.trimPin; }
    if (!T.tiltBlocked) tiltWarned = false;
    if (T.engine === "running" && !T.intakeSubmerged && T.tiltDeg > 5 && !intakeWarned && !T.capsized) { sysToast("Motor recolhido: sem água de refrigeração!"); intakeWarned = true; }
    if (T.intakeSubmerged) intakeWarned = false;

    fx.updateDrips(dtReal, V.skeg.getAbsolutePosition().clone(), T.propImmersion);
    if (T.gear !== lastGear) { audio.clunk(T.gear !== "N"); lastGear = T.gear; }
    audio.update({
      rpm: T.rpm, throttle: T.throttle, speed: Math.hypot(boat.vel.x, boat.vel.z), boil: Math.max(T.cavitation, 1 - T.ventilation),
      inGear: T.gear !== "N", propInWater: T.propImmersion > 0.5, revLimiter: T.revLimiter, cockpit: cam.mode === "cockpit", engine: T.engine, trimMotorA: T.trimMotorA, trimRelay: T.trimRelay, bilgeAlarm: mode === "game" && T.bilgeAlarm && !T.capsized && !T.sunk, stallWarn: mode === "game" && !!P.wing && T.stallWarn && T.airborne, bilgeFlowLps: T.bilgeFlowLps, bilgePumpOn: T.bilgePump && !T.sunk, bilgeWaterL: T.bilgeL, windlassA: T.windlassA, apparentWind: T.apparentWind, anchorRelay: T.anchorRelay, buzzer: T.buzzer, starterRpm: T.starterRpm, pullStart: T.pullStart,
      supercharger: V.kind === "jetski" || V.kind === "wig", // (ekranoplano: o assobio do turbo)
      airProp: V.kind === "airboat" || V.kind === "wig" || V.kind === "anfibio",
      propBladeHz: V.kind === "wig" || V.kind === "anfibio" ? (T.rpm / (P.propGear ?? 1) / 60) * 3 : undefined, // 3 pás depois da redução
      oilAlarm: mode === "game" && (!!T.turbine?.oilHot || T.extPwrFault || (tpanel.isOpen && tpanel.lampTestOn) || (spanel.isOpen && spanel.lampTestOn)) && !T.sunk, // + TESTE do painel // "master caution": óleo quente ou falha do EXT PWR
      // AR-9: o 2º V8 tem voz própria (rotação/carga/estado dele)
      ...(boat.units.length > 1 ? { rpm: T.rpms[0], throttle: T.throttles[0], rpm2: T.rpms[1], throttle2: T.throttles[1], engine2: T.engines[1], engine: T.engines[0] } : {}),
      // turbina: N1/N2, EGT (chama), arranque e velas de ignição — síntese própria (apito do compressor, rugido da combustão)
      electric: T.hv ? { rpm: T.rpm, kw: T.hv.shaftKw, ready: T.hv.ready } : undefined,
      telltale: telltalesOf(V).length > 0 && T.intakeSubmerged,
      diesel: T.diesel ? { turbo: T.diesel.turbo, cold: Math.max(0, Math.min(1, 1 - (T.coolantC - 26) / 30)) } : undefined,
      turbine: T.turbine ? { n1: T.turbine.n1, n2: T.turbine.n2, egt: T.turbine.egt, power: T.turbine.torque / 100 * T.turbine.n2 / 100, starter: T.turbine.starter, ignition: T.turbine.ignition, lit: T.turbine.lit, fuelLph: T.turbine.fuelLph } : undefined,
    });
    // buzina: do veículo quando você está nele; senão do barco (segurar B, ou toque no botão = 0,22 s)
    hornPulse = Math.max(0, hornPulse - dtReal);
    // buzina elétrica da lancha: tom e volume caem com a tensão da bateria (o bote tem buzina de ar; o carro, bateria própria)
    audio.setHorn(mode === "game" && (input.hornHeld || hornPulse > 0), driving || carOnly ? "car" : V.kind === "bote" || V.kind === "jetski" ? "apito" : "lancha", !driving && !carOnly && V.boat.systems.p.hasBattery ? T.houseV * 12 / T.nominalV : 12.6);
    if (lights && V.vis.lights) setNavLights(V.vis, true, T.houseV * 12 / T.nominalV); // luzes de navegação: brilho pela tensão
    if ((windHudT -= dtReal) <= 0) { windHudT = 0.25; hud.updateWind(wind.speed * MS_TO_KNOTS, wind.dirFrom - Math.atan2(boat.forward.x, boat.forward.z)); }
    hud.update(T, fpsSmooth, {
      "física (ms/frame)": physMs.toFixed(2),
      "render (ms)": instr.renderTimeCounter.lastSecAverage.toFixed(1),
      "reflexo+sombra (ms)": instr.renderTargetsRenderTimeCounter.lastSecAverage.toFixed(1),
      "chamadas de desenho": instr.drawCallsCounter.lastSecAverage.toFixed(0),
      "resolução": `${engine.getRenderWidth()}×${engine.getRenderHeight()} (${pixelRatio.toFixed(2)}×)`,
      "malhas ativas": String(scene.getActiveMeshes().length),
      "input": input.lastDevice,
      "ondas": water.intensity.toFixed(2),
      "pessoas na água": String(T.swimmers),
      "correnteza (m/s)": Math.hypot(water.getCurrent(boat.pos.x, boat.pos.z).x, water.getCurrent(boat.pos.x, boat.pos.z).z).toFixed(2),
    });
  });

  // começa no menu com a prévia do barco (ou direto no jogo com ?barco=lancha|bote|rapida|turbina)
  activate(V.kind);
  if (isKind(urlKind)) startGame(); else showSplash(); // abertura: splash → escolha do barco → jogo

  // diagnóstico: se a cena demorar a ficar pronta, lista o que está pendente
  const readyWatch = window.setTimeout(() => {
    const pend = scene.meshes.filter((m) => m.isEnabled() && !m.isReady(true)).map((m) => `${m.name}:${m.material?.name ?? "-"}`);
    const rtts = scene.customRenderTargets.filter((t) => !t.isReady()).map((t) => t.name);
    console.warn("[AquaRush] cena ainda não pronta " + JSON.stringify({ pend, rtts, env: scene.environmentTexture?.isReady() }));
  }, 4000);
  await scene.whenReadyAsync();
  clearTimeout(readyWatch);
  // medição do quadro (F3 e `__aqua.perf()`): tempo de render da cena, das texturas de reflexo/sombra e chamadas de desenho
  const instr = new SceneInstrumentation(scene);
  instr.captureFrameTime = true; instr.captureRenderTime = true; instr.captureRenderTargetsRenderTime = true; instr.captureActiveMeshesEvaluationTime = true;
  let logicMs = 0, logicT0 = 0;
  // tempo da lógica do quadro (física + HUD + visual), medido em volta dos observadores do "antes do render"
  scene.onBeforeRenderObservable.add(() => { logicT0 = performance.now(); }, undefined, true);
  scene.onBeforeRenderObservable.add(() => { logicMs += (performance.now() - logicT0 - logicMs) * 0.05; });
  const perf = () => ({
    fps: Math.round(fpsSmooth),
    "quadro (ms)": +instr.frameTimeCounter.lastSecAverage.toFixed(2),
    "render (ms)": +instr.renderTimeCounter.lastSecAverage.toFixed(2),
    "reflexo+sombra (ms)": +instr.renderTargetsRenderTimeCounter.lastSecAverage.toFixed(2),
    "seleção de malhas (ms)": +instr.activeMeshesEvaluationTimeCounter.lastSecAverage.toFixed(2),
    "física (ms)": +physMs.toFixed(2),
    "lógica do quadro (ms)": +logicMs.toFixed(2),
    "chamadas de desenho": Math.round(instr.drawCallsCounter.lastSecAverage),
    "malhas ativas": scene.getActiveMeshes().length,
    "malhas na cena": scene.meshes.length,
    "partículas vivas": scene.particleSystems.reduce((a, p) => a + p.getActiveCount(), 0),
  });
  (window as unknown as Record<string, unknown>).__perf = perf;
  scene.onAfterRenderObservable.add(() => hud.tickChips());
  engine.runRenderLoop(() => scene.render());
  window.addEventListener("resize", () => engine.resize());
  document.getElementById("loading")?.classList.add("done");
  const loadMs = performance.now() - t0;
  console.info(`[AquaRush] pronto em ${loadMs.toFixed(0)} ms — ${BUILD} — ${engine.description}`);

  // exposto para testes manuais/automatizados no console
  (window as unknown as Record<string, unknown>).__aqua = {
    get kind() { return V.kind; }, get boat() { return V.boat; }, get boatVis() { return V.vis; }, get mode() { return mode; },
    vessels, water, waterVis, fx, audio, world, scene, engine, cam, input, loadMs, startGame, showMenu, gpuCart, tube, para, wkb,
    /** (depuração/testes) troca para o barco `k` e começa o jogo, como escolher no menu */
    play: (k: VesselKind) => { activate(k); startGame(); },
    checkConvention: () => {
      const f = V.boat.forward;
      const bf = V.vis.root.forward;
      return { sim: f, babylon: { x: bf.x, y: bf.y, z: bf.z } };
    },
  };
};

boot().catch((e) => {
  console.error(e);
  const el = document.getElementById("loading");
  if (el) el.textContent = "Erro ao iniciar: " + (e as Error).message;
});
