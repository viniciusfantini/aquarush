# POC 1: Babylon.js (browser-first)

É a implementação **mais simples possível**, sem perder a física necessária. Roda direto no navegador, com TypeScript, Vite e Babylon.js e sem instalar nenhuma engine. A física é **própria e independente da engine**. A Babylon só desenha.

- Babylon.js `9.33.1` (`@babylonjs/core`, `@babylonjs/materials`)
- TypeScript `7.0.2`, Vite `8.3.5`, Node `24.16` (os testes usam o type stripping nativo do Node)
- Renderização WebGL2 (padrão) ou WebGPU (`?webgpu=1`)

## Arquitetura (GDD §9)

```
src/
  core/config.ts            perfis de qualidade low/med/high, passo de física (120 Hz)
  sim/                      SIMULATION: sem dependência de Babylon (roda no Node)
    math.ts                 vetores/quaternions (X direita, Y cima, Z proa)
    water.ts                IWaterSurface + GerstnerWater (altura, normal, correnteza, profundidade)
    world.ts                relevo do lago (função), ilha, rio, rampa, estrada, pátios, píer (colisores), correnteza
    params.ts               PARÂMETROS DOCUMENTADOS das 4 embarcações: SPEEDBOAT (AR-6), DINGHY (AR-3), RAPIDA (AR-9), TURBINA (AR-10) — contrato entre as 3 POCs
    hullShape.ts            forma do casco da lancha (seções) — fonte única do visual e da hidrostática do porão
    engineSystems.ts        combustível, arrefecimento, bateria/alternador/amperímetro, jump start, horímetro (12 ou 24 V: `nominalV`)
    turbine.ts              turbina a gás de eixo livre: N1, N2, EGT, torque, óleo, governador, sequência de partida, falhas
    boat.ts                 corpo rígido 6DOF (forças e torques), controles, N motores (EngineUnit: pistão ou turbina), hélice comum ou de superfície,
                            bancos de bateria, porão/bomba, alagar/afundar, emborcamento (habitáculo fechado), avarias
    anchor.ts               âncora de proa: cabo, unhar, garrar, molinete
    bilgeJet.ts             jato da bomba de porão como linha de emissão (referencial do barco)
    wind.ts                 vento em 5 níveis com rajadas
    wake.ts                 histórico da esteira (física + visual)
    mooring.ts              vaga do píer, poitas (BuoyField), boias do canal, largada atracada
    trailer.ts              carretinha (berço, postes, batente, cinta do guincho)
    towVehicle.ts           carro/caminhonete + carretinha articulada (TowRig)
    station.ts              posto, loja, oficina, vagas, frota de exposição (obstáculos)
  gameplay/vehicleInput.ts  contrato VehicleInput (GDD 9.2): marcha, acelerador, direção, trim, âncora, neutro, bomba, comando por motor (engineCmd)
  platform/input.ts         adaptadores teclado / gamepad / touch → VehicleInput (Z/X = empuxo diferencial)
  presentation/             WATER RENDERING + INTERACTION + UI
    waterMaterial.ts        shader GLSL: MESMAS ondas da física + esteira + reflexo planar + vidro + carneirinhos
    wakeMap.ts              mapa de esteira top-down (V de Kelvin, espuma da hélice, fervura de cavitação)
    waterInteraction.ts     orquestra o mapa de esteira + partículas (spray, rooster tail, bolhas, névoa — um conjunto por hélice)
    exhaustFx.ts            fumaça e fogo do escape da turbina (pela fase, chama, EGT e potência)
    waterJet.ts             jato de água de uma saída do casco (água de resfriamento da turbina pelo espelho)
    gpuCart.ts              GPU da doca (gerador a diesel de 28 V; lâmpada pelo estado) e o cabo até a tomada da AR-10
    turbinePanel.ts         painel de partida da turbina (Y): FADEC ou manual com as chaves + sistemas
    systemsPanel.ts         painel de sistemas (Y) dos barcos a pistão: baterias, registro, afogador, bomba de porão, luzes
    dragPanel.ts            janelas arrastáveis pela barra de título (posição salva)
    switches.ts             chaves de painel em CSS: alavanca, 3 posições, rotativo, chave de ignição, puxador, corda
    levers.ts               manetes do painel Y (topo, dupla, cana, potência + marcha) e o trim (power trim ou pino)
    environment.ts          terreno, árvores, píer, marina, restaurante, piscina
    boatMesh.ts / dinghyMesh.ts / rapidaMesh.ts / turbineMesh.ts   as 4 embarcações procedurais (PBR): motores, rabetas,
                            transmissão de superfície, hélices, canopy e escape da turbina
    boatGear.ts             âncora + cabo, jato da bomba de porão (gotas, espuma)
    helm.ts / pilot.ts      posto do piloto (painel, volante, manete, chave) e pessoas com IK (sentadas, em pé, na água)
    ramp.ts                 rampa, carretinhas, carro e caminhonete
    station.ts / restaurant.ts / fleet.ts / mooring.ts   estrada, posto, restaurante, frota de exposição, boias e cabos
    cameras.ts              externa (mola + órbita) e cockpit
    hud.ts                  HUD que lê só a telemetria real (relógios por barco: um ou dois motores, painel de turbina; âncora, porão, vento)
    audio.ts + engineWorklet.js  motor de popa, V8 (2 vozes), turbina, água, buzina, alarme, molinete, vento (Web Audio, procedurais)
  main.ts                   bootstrap, splash → escolha do barco → jogo, laço com física em passo fixo e render interpolado
index.html                  HUD, splash (imagem + JOGAR + idioma), menu de escolha do barco, painel de partida
public/splash.svg           ilustração da tela de abertura
tests/
  sim.test.ts               roteiro GDD A.12 + sistemas (headless, PASS/FAIL)
  debug-*.ts                diagnósticos: curva, trim, carretinha (`debug-trailer.ts lancha|bote|rapida|turbina`), rampa, âncora, porão,
                            alagar, vento, AR-9 (`debug-rapida.ts`), AR-10 (`debug-turbina.ts [trim]`), etc.
```

## Modelo físico (resumo)

A lancha é um **corpo rígido 6DOF** (massa seca de 1030 kg + gasolina, ocupantes e água do porão como cargas na posição; tensor de inércia diagonal com Steiner), integrado por Euler semi-implícito a **120 Hz em passo fixo**. Não há `Translate`: tudo são forças e torques. Os parâmetros ficam em `src/sim/params.ts`.

| Força | Como |
|---|---|
| Flutuação | 6 pontos (proa, centro e popa, bombordo e boreste). Empuxo = ρ·g·A·profundidade, mais amortecimento vertical |
| Arrasto | por ponto, nos eixos do casco: longitudinal (atrito ∝ área molhada) e lateral forte (quilha) |
| Planeio | sustentação ∝ ½ρu²·A·CL·ângulo de ataque local (incidência do fundo + atitude), na normal do fundo (gera arrasto induzido). **O planeio surge sozinho**: o casco sobe, a área molhada cai e o arrasto também |
| "Hump" | sistema de ondas do próprio casco (onda na proa, cavado na popa, em Froude ~0,5): a proa empina antes de planar. Mais resistência de ondas |
| Propulsão | empuxo na posição da hélice; cai com a velocidade (passo da hélice); direção = esterço + trim; ventila perto da superfície |
| Tilt (recolher) | segurando trim+ no fim do curso, a rabeta gira até +60° em torno do pivô no espelho. Funciona **engatado e andando em baixa rotação** (modo água rasa). O que bloqueia é a **carga no pé**: empuxo > 1800 N, rotação > 2200 rpm ou mais de 29 km/h. A velocidade de recolhimento cai com o empuxo. A posição da hélice e da entrada d'água giram junto: a hélice sai da água (sem empuxo) e o esguicho para. Em velocidade/rotação alta o tilt é bloqueado, como no power trim real |
| Trim | inclina o vetor de empuxo e age como flap da rabeta (força ∝ u² na popa). **Muda a atitude e a velocidade de fato** |
| Manete F / N / R | a marcha pedida vem de `VehicleInput.gear`. Toda troca passa por N com 0,45 s (embreagem da rabeta) e só engrena com o acelerador em lenta. Em N o empuxo é zero. Engrenado em lenta, o motor dá 4 % do empuxo (≈ 5 km/h para frente e ≈ 3 km/h em ré) |
| Massa e carga (v0.10) | massa **seca** de 1030 kg (casco + motor) no CG de referência, mais **gasolina** (0,74 kg/L, tanque em (0; −0,22; −0,9)) e **ocupantes** de 80 kg nos bancos (piloto em boreste, carona em bombordo, 2 no banco de popa). Cada peso é aplicado **na sua posição** (gera torque → trim e banda); a massa total e o tensor de inércia (Steiner) são recalculados a cada passo. Aproximação: o acoplamento translação–rotação do CG deslocado é desprezado (deslocamentos de poucos cm) |
| Elétrica (v0.32–v0.39) | **Bateria** de 50 Ah, tensão de repouso de chumbo-ácido: 12,7 V cheia, ~12,2 V a 50 %, ~11,9 V a 15 %, **~10,2 V zerada**. **Alternador** de 35 A (~9 A já em lenta, máximo perto de 3000 rpm), limitado pelo que a bateria aceita; regulador 13,6–14,2 V. **Amperímetro** no painel (+ carga, − consumo: partida −170 A, trim −30 A, molinete −27 a −120 A, bomba −4 A). Trim, tilt e molinete precisam de ≥ 9 V sob carga (senão só o relé estala); partida precisa de ≥ 10,5 V. **Jump start**: 10 Ah, até 200 A (acima disso a proteção desarma), conecta a qualquer momento, alimenta tudo enquanto ligado, desconecta sozinho quando o motor pega e recarrega a ~10 A em cruzeiro. Buzina e luzes seguem a tensão |
| Sistemas do motor (v0.9) | **Combustível**: tanque de 120 L, consumo pela carga (3 L/h em lenta a ~55 L/h a toda); perto do fim o motor engasga e depois morre; sem combustível não pega. **Temperatura**: termostato ~58–64 °C (aquece em ~1–2 min); sem água na entrada do pé sobe ~2 °C/s → alarme a 85 °C, **proteção a 90 °C** (limita a 2000 rpm e 30 % de acelerador), **desliga a 115 °C**; desligado esfria devagar e só pega abaixo de 90 °C. **Bateria** de 50 Ah (v0.12; tensões e alternador atualizados na linha "Elétrica" acima). Resistência interna de 9 mΩ (cheia) a ~39 mΩ (vazia): na partida (170 A) a tensão cai ~2 V com ela cheia e ~4 V a 40 %. Rotação do arranque = 260 rpm × (V − 7,5)/3,1; o motor pega depois de 3 a 5 voltas "úteis" (rotação de compressão > 60 rpm) e a tentativa desiste após 4 s ("não pegou"). Com a bateria zerada (< 10,5 V) nem o relé arma. Carga e descarga com **aceleração de jogo de 10×** (`batteryTimeScale`), documentada em `engineSystems.ts`. Autoteste de 1,1 s com apito antes do arranque. **Horímetro** soma o tempo ligado (salvo no navegador) |
| Cavitação | índice = f(carga × escorregamento da hélice). Com carga alta e pouca velocidade (arrancada), perde até 30 % do empuxo e o RPM sobe. Some em cruzeiro |
| Hélice × superfície (v0.8) | **imersão** = fração do disco (R = 0,19 m) dentro d'água; empuxo × imersão^1,5. **Aeração**: com o disco raso a hélice puxa ar e perde até 50 % a mais. **No ar**: sem carga, o motor sobe até o **limitador** (6100 rpm), que corta a ignição em pulsos (som de "bap-bap"). Em N a hélice gira solta: freada pela água quando imersa, quase sem freio no ar |
| Agarre lateral do casco | sustentação lateral da quilha/strakes ∝ u·v_lateral, aplicada perto do CG (sem efeito cata-vento), mais amortecimento de guinada. A lancha derrapa ~7° numa curva forte e, ao soltar o volante, a guinada morre em ~0,7 s **sem voltar para o lado oposto** (antes voltava ~16°) |
| Inclinação em curva | torque ∝ aceleração centrípeta (casco em V) + amortecimento de rolagem |
| Colisões | penalidade mola-amortecedor com atrito em 12 pontos de contato contra o fundo (função de altura), as rochas (esferas) e o píer (caixas). Desde a v0.45 o contato com o fundo/margem usa a **normal real do terreno** (gradiente do relevo) e o atrito no plano da encosta: parede íngreme barra o barco (não vira rampa) e numa encosta acima de ~24° (atrito 0,45) a gravidade o faz escorregar |
| Correnteza e ondas | a velocidade relativa à água usa a correnteza; as alturas vêm das mesmas ondas de Gerstner do shader |
| Vento (v0.36–v0.37) | 5 níveis (0 / ~6 / ~14 / ~23 / ~39 nós) com rajadas e direção oscilando. Vento aparente: longitudinal no CG (`airDragCdA`), lateral no centro vélico (`windage`) — deriva ~3 % do vento, banda e proa a sotavento. Não levanta ondas (lago); só carneirinhos no shader |
| Âncora (v0.34) | cabo pago/recolhido pelo molinete; ao tocar o fundo vira mola só de tração; poder de garra ∝ filame (cabo ÷ profundidade, ~5:1 = máximo de 4000 N na lancha); acima disso garra (ara o fundo); recolhendo puxa o barco e desunha |
| Porão, bomba, alagar e afundar (v0.34–v0.41) | entrada por **orifício** no furo (Cd·A·√(2g·Δh), A ∝ avaria^1,3, Δh = fora − nível de dentro, nos dois sentidos) e **vertedouro** na borda/espelho (1,8·L·h^1,5, respingos, menos andando, poço do motor segura 2/3). Nível: sob o piso pela forma do casco (15 % livre, ~480 L: o resto é espuma, tanque e longarinas), acima pelo cockpit (7 m²); o peso da água sobe e vai para o meio. **Superfície livre** (v0.42): a água solta corre para o lado mais baixo (I/V·tg θ, com 0,8 s de atraso; sob o piso 25 %) — popa baixa puxa mais água para trás e o barco pode virar. **Visual** (v0.42.1): a água solta sobre o piso é desenhada com o volume da simulação, superfície horizontal no mundo (`boatGear.ts`, grade sobre o cockpit, nível por busca binária do volume). **Drenos do cockpit** no piso da popa (2 × 1,5", sem válvula): com a popa abaixo da linha d'água a água entra por eles. **Bomba** 1500 GPH (v0.46.1; antes 750): Q = Qmáx·(1 − H/2,7 m)·f(tensão) ≈ 1,15 L/s, a vazão que ela tinha antes da curva; jato v = Q/A pela mangueira de 1 1/8". **Borda livre** < 3 cm = alagado/inavegável (~2.900 L na lancha, água calma); peso > empuxo máximo do casco (8,5 t) = afunda (~3.850 L). Com ondas é bem antes: com 1.500 L e ondas fortes a lancha vira: motor desliga, pessoas na água. Bote inflável não afunda |
| Ré e espelho (v0.43) | de ré o espelho (placa reta) vai na frente: arrasto ½·ρ·Cd·A·u² na área molhada dele (Cd 1) → ré a toda ~9 km/h; a água empilha contra ele (0,6·u²/2g) e soma à marola. O espelho é verificado em 6 trechos (rebaixo do motor no meio, convés de popa até os cantos): vertedouro + efeito de pá (Q = 0,8·largura·lâmina·v de ré) |
| Barco virado (v0.46) | o casco virado enche de água, menos a **bolsa de ar** presa sob o convés/console (35 % do volume alagável na lancha). O ar escapa pelo furo do casco e pelas frestas a v ≈ √(2·ρágua·g·h/ρar) ≈ 60 m/s; sem ar e com o peso acima do empuxo do casco, **afunda**. Afundado, as pessoas nadam até o ponto onde ele afundou e ficam **juntas em roda**. Bote inflável: os flutuadores seguram |
| Avarias | casco: pico de contato > 4× o peso; motor: pé raspando o fundo andando, baixar o motor contra o chão, batidas na carretinha/carro. Casco avariado arrasta mais e abre o furo do porão |

**Água compartilhada:** `GerstnerWater.shaderParams()` envia ao shader exatamente as ondas que a física consulta. `getHeight` inverte o deslocamento horizontal de Gerstner por iteração de ponto fixo. No teste, o desvio médio entre o casco e a superfície é de 3 cm.

> Referência completa da lógica elétrica e dos motores: [`docs/SISTEMAS_ELETRICOS_E_MOTORES.md`](../../docs/SISTEMAS_ELETRICOS_E_MOTORES.md).

## Sem travas irreais: consequências físicas (v0.84.0)

Pedido do usuário: tirar as travas que não existem no mundo real e deixar as consequências físicas.

- **Abastecer com o motor ligado**: permitido, com um aviso (vapor de gasolina). A HV do AR-E continua sem carregar em READY (isso é real).
- **Foils do AR-E** (`hydrofoil.actuatorN` 9 kN no lugar de `retractMaxSpeed`): a carga contra o atuador é o peso que os foils sustentam mais ½ρu²·área (`foilActLoad`). Ele anda mais devagar com carga (`1,15·(1 − carga/força)`), empaca acima da força (`foilBlocked "load"`, puxa o dobro da corrente e esquenta) e, forçado ~8 s, **queima** (`foilJammed`, `"jammed"`) até o reparo. Na prática empaca a ~12 km/h e sempre voando.
- **Tilt** (`tiltMaxSpeed`/`tiltMaxRpm` removidos do contrato): só o empuxo da hélice acima de `tiltMaxThrust` impede. Em N andando o motor sobe (a hélice sai da água).
- **Pino do bote**: a trava do acelerador saiu; a mão não levanta o motor com a hélice empurrando acima de `tiltMaxThrust` (250 N).
- **Câmbio**: engata com qualquer aceleração; acima de ¼ da faixa de rotação o tranco avaria (`shiftShock`: 0,3 × (fração − 0,25) de avaria do motor). Jato e elétrico não têm embreagem de garras.

Testes novos: foils empacados a 17 km/h, atuador queimado e reparado, foils baixando a 5 km/h (13 s em vez de 12), tilt subindo em N a 47 km/h, câmbio engatado a 5800 rpm (11,6 % de avaria) e na lenta (0 %). Verificado no navegador (AR-E a 18 km/h: "STALLED (LOAD)" em inglês). Resultado: **982/983 + 1 KNOWN**.

## Revisão geral dos 12 barcos (v0.83.2)

Roteiro no navegador (`__aqua.play(k)`, partida pelo P, 9 s a 50 % em águas abertas, painel Y aberto): todos ligam e
andam, nenhum vira, nenhum NaN na telemetria, nenhum erro de script (só o aviso benigno "ResizeObserver loop" ao abrir
o painel).

| Barco | Partida | 50 % | Esguicho | HUD | Y |
|---|---|---|---|---|---|
| AR-6 | 2,9 s | 46 km/h | 1 | trim/marcha/âncora | trim, luzes |
| AR-3 | 3 puxadas (frio, sem afogador) | 28 km/h | 1 | pino | pino, câmbio, lanterna |
| AR-9 | 2,2 s | 54 km/h | 0 (V8 de centro) | 2 conta-giros | trim (rabetas) |
| AR-10 | 24 s (FADEC) | 36 km/h | 0 | turbina | painel de partida |
| AR-J | 2,6 s | 76 km/h | 1 | VTS | VTS, sem luzes |
| AR-P | 2,6 s | 32 km/h | 0 | sem trim/marcha/âncora | sem trim |
| AR-W / AR-A | 2,8 / 3,1 s | 38 / 25 km/h | 0 | compensador | — |
| AR-8 | 3,2 s | 48 km/h | 1 (costado) | **sem trim (corrigido)** | **sem trim (corrigido)** |
| AR-E | 1,6 s (READY) | 19 km/h (casco) | **0 (corrigido)** | sem trim | — |
| AR-T | 3,5 s | 37 km/h | **0 (corrigido)** | sem trim/marcha | **cana sem câmbio (corrigido)** |
| AR-R | 2,6 s | 55 km/h | **2 (corrigido)** | 2 conta-giros | **trim de popa (corrigido)** |

## Bote de resgate: gaiola dos motores e controlador de sirene (v0.83.1)

- `rescueMesh.ts`: engradado de inox fixo envolvendo os dois motores (aberto embaixo atrás para o tilt), adesivo
  `hpDecalMaterial(115)` nos capôs. `boat.ts`: `sirenHold` ("manual" / "airhorn") passa por cima do modo travado
  (`sirenNow`). `audio.setSiren`: MAN sobe em ~1,5 s e cai em ~3 s; buzina de ar = dois tons graves (172 / 217 Hz).
- Painel Y: CONTROLADOR DE SIRENE (botões com LED); MAN e BUZINA DE AR soltam ao levantar o dedo/mouse em qualquer
  lugar. Verificado no navegador (pt e en). Critérios novos: 2.

## Bote de resgate AR-R (v0.83.0)

- 12ª embarcação (`RESCUE`, `?barco=resgate`): RIB de 6,5 m com dois motores de popa (o mesmo código de N motores da
  AR-9: um banco por motor, chaves, Z/X), protetores de hélice e arco de inox (visual), `rescue` (giroflex 6 A,
  sirene 14 A na casa). Telemetria `rescue`; sem tensão o giroflex apaga e a sirene cala (as chaves ficam).
- Calibração (`node tests/debug-resgate.ts`): ~83 km/h só o piloto, ~79 com 5; curva fechada a toda rola ~7–8°;
  BB em frente + BE em ré gira ~40° em 8 s; giroflex + sirene = ~20 A.
- Visual (`rescueMesh.ts`) e som (`audio.setSiren`) verificados no navegador, em português e inglês. Critérios: "resgate" (8).

## Boca do cânion: molhes, barra, correnteza e mar mexido (v0.82.0)

- `world.ts`: `INLET` (molhes em x = −86 ± 24, de z 1676 a 1808, crista 1,6 m, talude ~1 : 1), `jettyHeight` somado ao
  relevo (o casco bate nas pedras pelo contato normal com o terreno), canal ≥ 4,5 m entre eles, barra a −2,6 m em
  z ≈ 1838; `INLET_CURRENTS` (2,4 m/s no canal, 1,0 m/s em leque fora); `INLET_SEA` (3 ondas: 16 m/0,38 m, 9,5 m/0,22 m,
  5,2 m/0,10 m, vindas do mar; elipse 95 × 120 m centrada logo depois das pontas).
- `water.ts`: `LocalSea` — as ondas locais entram no `displace` (física) com a máscara no ponto de grade e saem em
  `shaderParams()` para o shader (mesma fórmula); não seguem a `intensity` (a barra fica mexida mesmo com o lago espelho).
- Visual: `inletVis.ts` (~400 blocos em thin instances, torres), espuma de arrebentação no shader (`vBreak`).
- Medido: 1,3 m de crista a cavado na boca, 0 fora dela; a AR-6 a 45 % sai pela boca jogando (37° de arfagem pico a
  pico) sem virar; jogada contra o molhe, para nas pedras. Verificado no navegador (vista de cima e saindo pela boca).

## Long-tail tailandês AR-T (v0.81.0)

- 11ª embarcação (`LONGTAIL`, `?barco=longtail`). Física: `longTailRot()` (direção por fora, subida do eixo por
  dentro — a hélice anda de lado e o empuxo sai ao longo do eixo, inclinado 15°: também levanta a popa), `tilt` à mão
  (E/Q, 0,22 rad/s), `directDrive`, `updateDiesel` (velas, turbo com wastegate, fumaça). Detalhes dos sistemas em
  `docs/SISTEMAS_ELETRICOS_E_MOTORES.md` §10g.
- Calibração (`node tests/debug-longtail.ts 1 1`): ~108 km/h só o piloto, ~103 com 4; turbo de 0,05 bar 1 s depois
  de acelerar a 1,8 bar no regime; curva a toda sem emborcar (rolagem < 2°); eixo levantado: hélice fora, motor +25 °C
  em 30 s.
- Som: processador `aqua-diesel` no `engineWorklet.js`; `node tests/engine-audio.check.mjs` grava
  `tests/out/diesel-lenta-fria.wav`, `diesel-a-toda.wav` e `diesel-arrancada-e-solta.wav` (rms 0,14 / 0,50 / 0,31, sem NaN).
- Verificado no navegador: partida a frio com as velas e fumaça branca, arrancada com fumaça preta, 101 km/h,
  painel Y e HUD (inclusive em inglês, sem textos faltando). Critérios: grupo "long-tail" (18).

## Barco elétrico com foils AR-E (v0.80.0)

- 10ª embarcação (`FOILER`, `?barco=foil`): 9,5 m, seca 2700 kg, piloto + 12 passageiros (`SeatId` `p1`…`p12`).
- `sim/electric.ts` (`ElectricDrive`): HV de 126 kWh / 400 V (108s NMC), contatores com pré-carga, BMS nos 12 V
  (`minV12`), READY, `availKw` (motor 140 kW; tartaruga < 6 %; motor > 105 °C), temperaturas, carregador do cais
  (60 kW × 20 no tempo de jogo). Detalhes em `docs/SISTEMAS_ELETRICOS_E_MOTORES.md` §10f.
- `sim/hydrofoil.ts`: `foilForce` (perfil com flap, superfície livre `1 − 0,5·e^(−2d/c)`, ventilação rompendo a
  superfície), `strutForce` (placa vertical: arrasto + força lateral; o de trás gira com o pod = leme) e `fcsStep`
  (altura PID no flap comum da frente, rolagem coordenada φ = atan(V·r/g) no diferencial, arfagem no flap de trás;
  integradores em altura, arfagem e rolagem com anti-windup). Foil da frente com CL maior que o de trás → ponto neutro
  atrás do CG (estável em arfagem).
- `boat.ts`: `applyFoils` (atuadores com trava de velocidade, 12 V e fundo; flaps; forças; contato dos foils com o
  fundo + avaria), pod que sobe com os foils (`podLift` na hélice e no `lowerUnitTip`), potência pelo disco atuador.
- Calibração (`node tests/debug-foil.ts 0.7 13`): decola a ~27 km/h (foils ≥ 95 % do peso), voa a 0,50 m, arfagem
  ~0,3°, ~41 km/h com ~87 kW; a toda ~48 km/h (121 kW no eixo); curva com 14° de inclinação; com ondas a altura
  oscila 0,3–0,6 m sem tocar a água. Modo casco (foils recolhidos) a 70 %: ~16 km/h.
- Critérios: grupo "hydrofoil elétrico" (29). Verificado no navegador: decolagem, voo, curva inclinada, pouso,
  recolhimento, painel Y e HUD.

## AR-8 sem rooster tail (v0.79.1)

- `params.shaftDrive` (AR-8): hélice de eixo sob o casco. Em `waterInteraction.ts` o rooster tail fica em 0 e a névoa de
  cavitação/ventilação cai de 140 para 25/s (a fervura fica sob o casco). Só visual; física igual. Não verificado no
  navegador (extensão do Chrome desconectada) — typecheck, test:sim e build OK.

## Painel Y de tamanho fixo e lastro em relógios (v0.79.0)

- `#spanel .sw-cell { min-width: 112px }` e `.rd { width: 0; min-width: 100% }` (+ `#tpanel .sw-cell .rd`): a leitura não
  participa da largura da célula; corta com "…" e o texto completo vai no `title`. `SystemsPanel.lockSize`/`unlockSize` e
  `TurbinePanel.setOpen`: na primeira abertura depois de montar, travam `width`/`height` em px (o conteúdo que não couber
  rola por dentro). Medido no navegador ligando/desligando BAT, luzes, bomba, controle de velocidade, lastro e a partida:
  sem mudança de tamanho.
- Lastro: `ballastGaugeOpts`/`setBallastGauges` (`systemsPanel.ts`), 3 `RoundGauge` (BB, BE, PROA) no Y (célula `.bal-g`)
  e no HUD (`HudOpts.ballast`), lendo `telemetry.ballastTanks` e `ballastPump`.

## Wakeboard: um rastro só, de verdade (v0.78.1)

- `wakeMap.ts`: a espuma da crista principal dos braços do V × mín(1, 4·`size`) — com `size` 0 (prancha) não há braços.
  Na v0.77.5 só a altura tinha sumido; a espuma seguia desenhando as duas linhas laterais.
- Spray da prancha (`WakeboardVisual`): só com a borda carregando (> 1,2 m/s²), até 220/s, partículas menores e mais curtas.

## Controle de velocidade da AR-8 e indicadores por evento (v0.78.0)

- Parâmetro novo do contrato `cruise` (AR-8). `Speedboat.applyCruise` no começo do `step`: PI na velocidade
  (Kp 0,05/km/h, Ki 0,012/km/h·s, integrador limitado a 0–1, parte do acelerador atual ao ligar) com atuador de 0,25 s;
  acelerador = mín(manete, controle) — a manete é o limite. Só age em F e com o barco de pé. Telemetria `cruiseOn`,
  `cruiseKmh`, `cruiseThr`, `cruiseLimited`. Painel Y: chave + `− / +` (0,5 km/h, 5–70). Critérios: 30 km/h com lastro
  cheio → 30,0 ± 0 nos últimos 20 s; ajuste a 36 → 36,0; manete a 15 % → limita e avisa; desligado → a manete comanda (64 km/h).
- HUD (`Hud.setupChips`/`tickChips`, chamado depois do render): indicadores de estado com a classe `stat`, escondidos
  com `#status.compact` (botão `#h-ind`, `localStorage` `aquarush.statusChips`); indicadores de evento (`EVENT_CHIPS`):
  ao perder `.warn`/`.show` ganham `.linger` (sem piscar, cor apagada, último texto) e `.fade` aos 4 s (opacidade em 1,5 s).
  **Ao criar um indicador novo, ponha o id em `STATUS_CHIPS` ou `EVENT_CHIPS`.** Chip novo `#h-cruise`.

## Manobras com o barco estável e todos reunidos no barco virado (v0.77.6)

- `Wakeboard.settleT`: soma o tempo com o barco estável (variação de velocidade < 0,6 m/s² e guinada < 0,15 rad/s) com
  ela em pé; desconta 3× mais rápido fora disso; zera ao ficar em pé. Antes de `settleS` (4 s) ela mira o meio da esteira
  (velocidade lateral até 1,5 m/s) e não pula. Critérios: não se afasta do meio nos 3 s depois de levantar; 1º pulo ≥ 3,5 s.
- Barco virado (`hooked.capsized`), em cada esporte: `TowTube` (a pessoa cai, motivo "barco virou"), `Wakeboard` (solta
  o manete), `Parasail` (a corda solta; no ar desce) — a corda é solta e `toBoat` guarda o barco; na água cada um nada
  (`swimToward`, 1,1 m/s) até `gatherSpot(barco, ângulo)`: boia a 108°, wakeboard a −108°, parasail a 180° da proa, a
  meia-boca + 1,6 m do centro (os ocupantes têm os lugares deles). Se o barco é desvirado e anda (> 3 m/s), `toBoat` é
  esquecido. Critérios: boia 2,8 m, wakeboard 2,9 m, parasail 3,2 m do barco virado.

## Wakeboard: um rastro só (v0.77.5)

- `Wakeboard.wakeSample()` com `size` 0: sem os braços do V (Kelvin) nem as ondas transversais; fica a espuma central
  (`thr`), que é um rastro só. Na física a prancha deixa de somar marolas (eram ~1 cm).

## Wakeboard: tranco de verdade (v0.77.4)

- `Wakeboard.slackT` (tempo com a corda esticada > 80 N): cai por "tranco" só se a corda esticou há < 0,6 s e passou de
  `fallJerkN` (3,8 kN), ou se passou de 1,9 × `fallJerkN`. Antes qualquer tensão > 3,8 kN derrubava — e a saída da água
  acelerando forte (prancha atravessada) passa disso com a corda já esticada. Critérios novos: corda esticada + a toda →
  0 quedas, em pé em 4,1 s, pico 2,8 kN; corda frouxa + a toda → tranco.

## Wakeboard: esteira da prancha, afundar e sair da água (v0.77.3)

- `WAKEBOARD`: `riseV` 3,5 → 5,0 m/s, `riseS` 1,5 → 2,4 s, `sinkV` 4,2 m/s (novo), `sinkS` 0,9 s (novo). Começa a sair
  com a corda puxando e > 3,8 m/s; no `rising` a prancha atravessada ara a água (arrasto da água × 1,6 × (1 − rise)); sobe
  no ritmo normal acima de `riseV`, a 40 % entre 3,8 m/s e `riseV`, e desce (afunda) abaixo disso; em pé, abaixo de `sinkV`
  volta ao `rising` com rise = 1 e afunda em `sinkS`. Medido: em pé em 5,5 s (65 %), 6,2 s (50 %), 9,8 s (40 %) com
  lastro cheio; desacelerando, afunda 1,2 s depois de < 15 km/h, com o barco ainda a 7 km/h.
- Esteira da prancha: `Wakeboard.wakeSample()` (só em pé na água, `size` 0,18) → `wkbWake` (`WaterWithWake.extra` e
  `WakeMap.extra`). Spray da borda (`WakeboardVisual.spray`, até 600 partículas/s) para fora da curva, ∝ aceleração da borda.

## Bombas de porão, alarmes, estol, nado de volta, prancha nos pés e lastro no Y (v0.77.2)

- Bombas: `pumpLph` 5700 → 9500 (AR-6, AR-9, AR-10 e AR-8), `pumpA` 8, saída de 1 1/2" (`outletAreaM2` 1,14e-3);
  aeronaves 2000 → 3500 L/h. Medido: 1,87 L/s com ~0,8 m de coluna (antes 1,15), jato 1,6 m/s, 8,3 A.
- `bilgeWarn` (aviso laranja fixo, sem som: bomba trabalhando ou > 15 L) × `bilgeAlarm` (som + pisca: > 120 L, ou > 30 L
  entrando mais do que a bomba tira). Critérios: furo de 17 % → aviso sim, alarme não; furo de 85 % (antes 60 %: com a
  bomba nova ele já não vence) → alarme.
- Buzina de estol (`audio.ts`, `stallGain`: duas ondas a ~760 Hz, passa-faixa): com `telemetry.stallWarn` no ar.
- Nado de volta: `TowTube.updateRider` nada sempre atrás da boia (subir só com a boia < 1 m/s); `Wakeboard` caída e
  engatada nada na direção do manete (1,1 m/s).
- Prancha do wakeboard filha do corpo (`boardRoot.parent = rider.group`, sob as solas, girada −90°): uma peça só.
- Painel Y (`SystemsPanelCaps.ballast`, `setBallast`): chave de três posições ENCHER / PARAR / ESVAZIAR (LED com as
  bombas trabalhando) e leitura `██████░░░░ 64 % · 480 L · enchendo · BB 70% · BE 70% · PROA 51%`; telemetria nova
  `ballastL`, `ballastMaxL`, `ballastTanks`, `ballastPump`.
- Teste 6 (roll com ondas fortes): 41,7° → 31,5° (menos água no porão com a bomba nova) — saiu do `KNOWN`.

## Wakeboard mais realista: twin-tip, postura e manobras (v0.77.1)

- Prancha (`buildBoardMesh` em `wakeboardVis.ts`): ribbon de 40 seções, 1,38 × 0,43 m, cantos com raio 0,10 m, 3,2 cm,
  rocker 6,5 cm nas duas pontas, cores por vértice (topo, rail, fundo, faixas simétricas), 4 quilhas e botas em ±12°.
- Pessoa: pose nova `Pilot.ride(feet, rot, spread, crouch)` em `pilot.ts` (pés a ±0,27 m ao longo da prancha, joelhos
  por IK de 2 segmentos, quadril desce até 0,3 m). Rotação = inclinação (contra a corda ∝ tensão/peso até 0,42 rad + borda
  ∝ aceleração lateral/g até 0,5 rad) × rumo de frente para o lado (base regular ou switch); no ar a manobra gira em torno
  do centro do corpo (0,85 m acima dos pés). Manete entre as mãos, no quadril, do lado do barco.
- Sim (`wakeboard.ts`): `regular` (base), `edgeAx/edgeAz` (borda), `crouch` (0,35 normal → 0,65 cortando para a marola →
  0 no impulso → 0,55 no ar → 0,9 no pouso); pula só com `inward` (velocidade lateral em relação ao barco > 2 m/s rumo ao
  centro); manobras grab 0,3 s, 180 0,36 s (pousa de switch), 360 0,5 s, backroll 0,65 s. Critério novo: 100 % dos pulos
  cortando para dentro.
- Água (`waterMaterial.ts`): `needDepthPrePass` — a esteira de ~1 m do lastro perto da câmera mostrava os triângulos de
  trás da crista por cima (a água é transparente e não escrevia profundidade). Medido: 24,7 fps com, 24,3 sem. Também:
  pontas retas nos trechos da esteira no mapa (`lineCap` "butt") e altura da esteira com média de 5 amostras no vértice.

## Wakeboard, lancha de wakeboard AR-8 e posto náutico (v0.77)

- **AR-8** (`WAKEBOAT` em `params.ts`, `VesselKind` "wake"; visual `wakeboatMesh.ts` sobre o casco da AR-6): 1550 kg seca,
  350 hp (15 kN), hélice sob o casco (`propPos` 0/−0,62/−2,3) e leme no pivô (`drivePivot`), `trimMode` "none", espelho
  inteiro (`bilge.transomY` 0,44, sem rebaixo), ponto de reboque `tow` no alto da targa (0/2,15/−0,75, olhal único) e
  **lastro** (parâmetro novo do contrato `ballast`: 3 tanques 260/260/230 L, enche 7 L/s, esvazia 10 L/s, `wakeBoost`
  1,45): cada tanque é uma carga de água (1 kg/L) na posição dele (`Speedboat.ballastL`, `ballastCmd`, `updateBallast`)
  e a esteira cresce `wakeBoost` × (1 + 1,1 × fração) (`WakeSample.size`). Tecla 4 (ação `ballast`), chip `#h-ballast`.
  Medido: 67 km/h a toda; enche em 37 s; +750 kg, afunda 7 cm, borda livre parada 46 cm; esteira 12–25 m atrás
  38 cm → ×1,83 com lastro (com 1000 L a borda caía a ~20 cm e a marola entrava pela popa: reduzido para 750 L).
- **Wakeboard** (`sim/wakeboard.ts`, visual `wakeboardVis.ts`, píer `wakePierLayout`/`WAKE_BASIN` em x = 240):
  corda de 20 m (2,2 kN/m) no ponto `tow`; estados pier → water (boiando com o manete; barco parado = afundada) →
  rising (> 3,5 m/s e corda > 200 N, 1,5 s) → riding (prancha na superfície = água + esteira NOVA,
  `WakeField.heightAtYoung`, porque a física só tem a esteira de ≥ 3 s; arrasto 4,2·v²; borda até 4,5 m/s² levando-a
  de ±7 m de um lado ao outro, velocidade lateral em relação ao barco) → air (pula quando a superfície sob ela sobe
  > 1 m/s e para de subir: vy = 0,55 × subida + 1,1 m/s, até 3,8 m/s; manobra pelo voo esperado: grab 0,3 s, 360 0,5 s,
  backroll 0,65 s) → riding, ou fallen (aterrissagem com vy relativa à superfície < −7 m/s, manobra < 92 %, tranco
  > 3,8 kN). Caída, o manete fica na ponta da corda arrastado pelo barco; ela pega se ele passar a < 2,2 m, devagar
  (< 3 m/s) com o barco < 3,5 m/s e 1,5 s depois da queda. G engata/solta (uma atividade por vez); C = câmera nela.
  Medido (`node tests/debug-wakeboard.ts`): levanta em ~5 s; a 50 % com lastro, 11 pulos em 74 s, até 0,75 m, 360 e
  backroll; passando em lenta com a corda, pega em ~54 s (percurso) e sai de novo em 3,3 s.
- **Posto náutico** (`fuelPierLayout`/`FUEL_BASIN` em x = −95, `fuelBerth`, `sim/fuelDock.ts` `fuelDockState`): F
  abastece encostado no lado leste da ponta (costado a < 1,6 m da borda, < 0,6 m/s, motor desligado), 1,5 L/s na AR-6.
- Pátio do posto: 9 vagas (8 conjuntos estacionados + a livre).
- Navegador: AR-8 com targa e plataforma; wakeboard levantando a 29 km/h, backroll no ar e pouso em pé; posto
  náutico abastecendo 5 → 11 L em 4 s.

## Modo história no menu (desabilitado) (v0.76.6)

- `index.html`: `#splash-story` ("JOGAR MODO HISTÓRIA", `disabled`, faixa `.band` "EM BREVE" girada no canto), acima do
  `#splash-play`; textos no `i18n.en.ts` ("MODO HISTÓRIA", dica). Navegador: botão desabilitado, faixa sem cobrir o
  texto; em inglês "PLAY STORY MODE" / "COMING SOON".

## Represa sem bancos rasos: talude em metros (v0.76.5)

- `baseGround`: na faixa 0,45 < r < 1,25 do contorno do lago, a distância à margem em metros é estimada por
  (1 − r)/|∇r| (diferença finita de 2 m); dentro d'água o fundo = −0,8 − 6,2·smoothstep(0, `LAKE_SHELF_M` = 45 m, d);
  fora, −0,8 + 2,6·smoothstep(0, 22 m, −d) (mesma linha d'água e mesma praia de antes). Antes era smoothstep em r
  (0,5→1,0), que nos lobos de 500 m virava uma plataforma de ~250 m com 1–2,5 m de fundo.
- Medido (grade de 10 m, distância à terra por BFS): água < 1,8 m a ≥ 40 m da margem 7236 células (0,72 km²) → 1
  (100 m²). Critérios novos em "lago": essa área ≤ 2000 m² e 6,4 m de fundo a 45 m da margem de um lobo grande.
- A marina ficou mais funda que a bacia dragada (3,35 m no ponto de partida, 3,7 m na vaga): os critérios "partida" e
  "embarque" subiram o limite de cima de 3 para 4,5 m (o mínimo, que garante água para o motor, não mudou).

## Olhais no espelho de popa, argolas no bote, olhal único nas aeronaves (v0.76.4)

- `buildTowEyes(..., mount)`: raio de trás para a frente (espelho) ou de fora para dentro no flutuador (bote, `"tube"`)
  contra as malhas do casco, com a normal da superfície; o "U" fica deitado (plano horizontal), saindo pela normal;
  chapinha de inox vertical no espelho, ou remendo de borracha redondo no flutuador. `towEyesVisual` guarda os pontos
  reais (ponta do "U") e o `TowBridleVis` usa eles.
- Parâmetros `tow` no espelho de cada barco (raio no navegador: AR-6 −2,95; AR-9 −4,3; AR-10 −5,0; AR-J −1,72; AR-P
  −2,45; AR-W −3,5; AR-A −2,29 → parâmetro −2,3); bote 0,72/0,18/−1,3 (flutuador em x = 0,80); AR-W e AR-A com olhal
  único (`leg` 0). Critério da hélice no ar: argola ≥ 0,5 m atrás (AR-A 0,6 m) e ≥ 0,5 m abaixo.

## Olhais de reboque fixos no barco (v0.76.3)

- `buildTowEyes` (`ropeTube.ts`), chamado no `makeVessel` para cada embarcação: "U" de inox (tubo em meia-volta) e
  chapinha nas posições `tow` (±eyeX, eyeZ), filhos do `root` do visual; a altura vem de um raio de cima para baixo
  contra as malhas do barco (superfície real do casco; se não achar a até 0,6 m, usa `eyeY`). O `TowBridleVis` não
  desenha mais os olhais (só os braços e a argola). Navegador: AR-6 (cantos do espelho), AR-P (deck de popa), AR-J
  (gancho na traseira), sem nada engatado.

## Esteira da boia e Y contornando o motor (v0.76.2)

- **Esteira da boia**: `WakeSample.size` (escala da onda; boia 0,32) e `WakeField.updateFrom(dt, live, cx, cz)` para uma
  fonte que não é o barco; `TowTube.wakeSample()` (proa/popa = frente/trás da boia, sem amostra no ar ou no píer). No
  `main.ts`: `tubeWake` somado à água da física (`WaterWithWake.extra`) e ao mapa de esteira (`WakeMap.extra`; sem
  bigode de casco e sem escape). Critérios: marola máx. 6,2 cm atrás da boia, 0,32× a do barco.
- **Y**: Verlet da argola no referencial do barco (gravidade girada, amortecimento 0,9/quadro), mola para o alcance na
  direção da corda, braços com comprimento máximo, argola fora da caixa de exclusão do motor (`keepOuts`: motor de popa,
  rabetas da AR-9, hélice de superfície; não há caixa no jato e nas hélices no ar). Braços desenhados como Bézier
  quadrática (`RopeTube.updateCurve`) com a barriga da folga; se a curva entra na caixa, o ponto de controle sai pelo
  lado do olhal até contornar. Navegador (AR-6): parado → braços em arco em volta do motor até a água; a 45 % em curva
  → curvas lisas até a argola, sem atravessar o motor.

## Y de reboque com movimento (v0.76.1)

- `TowBridleVis` (só visual): argola integrada por Verlet (gravidade, amortecimento 0,985 por quadro), braços como
  restrição de comprimento máximo (4 iterações), chão = água (ou deck). Com a corda tensionada (> 20 N), mola para o
  ponto mais à frente que a argola alcança na direção da corda (candidatos: olhal + L·dir de cada lado e o ponto do
  círculo de interseção das duas esferas), rigidez crescente com a tensão. Braço tenso reto; frouxo com a barriga da
  folga (`RopeTube.sagFor`). A corda da boia/parasail sai dessa argola.
- Navegador (AR-6): parado → Y pendurado até a água; a 45 % em curva (corda 689 N) → argola para o lado do puxão e o
  outro braço em arco.

## Fixação da corda: olhais e "Y" em todas as embarcações (v0.76)

- Parâmetro novo do contrato `tow` {eyeX, eyeY, eyeZ, leg} em todos os barcos (`params.ts`): AR-6 ±0,9/0,4/−2,9, Y de
  1,6 m; AR-3 ±0,65/0,3/−1,45, 1,0; AR-9 ±1,0/0,45/−4,2, 1,6; AR-10 ±1,05/0,45/−4,9, 1,8; AR-P ±1,0/0,15/−2,35, 1,4;
  AR-W ±0,6/0,25/−3,3, 1,0; AR-A ±0,5/0,3/−3,3, 0,9; AR-J gancho único 0/0,25/−1,65.
- `TowTube.towEyes`/`towLocal` (argola = ápice do Y) e `TowTube.applyTow`: a força da corda (boia e parasail) se
  divide entre os olhais resolvendo T1·l1 + T2·l2 = F no plano horizontal (braço com tração negativa = frouxo). Visual:
  `TowBridleVis` (dois braços brancos + argolas de inox) nos visuais da boia e do parasail.
- Critérios (`corda de reboque`): argola 0,4–0,66 m atrás da hélice/rabeta (água), 1,4–2,35 m atrás e 0,7–1,3 m abaixo da
  hélice no ar, gancho do jato 0,37 m acima do bocal, olhais dentro da boca; Y reto 50/50, puxado de lado 100 % no olhal
  do lado; as 8 embarcações rebocam a boia a 30 % sem virar (diferença de velocidade 0–0,1 km/h).
- Navegador: AR-6 com o Y passando por fora do motor até a argola atrás dele; AR-P com o Y baixo, sob a gaiola.

## Velame em textura e corda que escorrega pela borda (v0.75.7)

- Velame: UV próprio (u = azimute a partir de trás, v = altura da boca ao topo) e uma `DynamicTexture` 2048×1024 com os
  12 gomos, as bainhas, as duas saídas de ar ovais inclinadas (recortadas com `destination-out`, bainha escura) e o
  respiro do topo; alfa por teste (recorte nítido, sem problema de ordenação). Esfera de 72 segmentos.
- Corda (`RopeTube`): 48 pontos e 10 lados. Chão da corda no parasail: o deck dentro do píer e, a até 1,2 m da borda,
  uma dobra que desce em parábola até a água — a corda passa por cima da quina.
- Navegador: corda deitada na plataforma descendo pela borda até a água; velame em voo com as saídas de ar ovais lisas.

## Velame com saídas de ar, tecido vivo e corda sobre o deck (v0.75.6)

- Velame (`ParasailVisual`): esfera de 44 segmentos atualizável; cores e alfa por vértice: duas fendas atrás (|x| 0,14–0,46 R,
  y 0,3–0,62 R, z < −0,2 R; alfa 0, bainha escura) e o respiro do topo (y > 0,985 R). Orientação por base explícita
  (`RotationQuaternionFromAxis`: Y = eixo do velame, Z = direção do barco projetada) para as fendas ficarem atrás.
  `flutter(amp)`: deslocamento radial por gomo (sen(12θ + 7,1t) e sen(3θ − 2,3t)), zero na boca; amplitude 0,16 m nas
  mãos da equipe, 0,035–0,075 no ar. No ar o eixo balança ±2° (0,55–1,1 rad/s); na plataforma o leque oscila.
- Equipe a 4,1 m atrás da pessoa, de frente para o lago, braços para cima e para a frente no pano (balançando).
- Corda (`RopeTube.sagFor`, `floorAt`): frouxa, flecha = ½·√(L² − d²) (máx. 8 m); nenhum ponto abaixo do deck do píer
  (dentro da área dele) nem da água. A corda da boia usa a mesma folga (16 m).
- Navegador: na plataforma, corda deitada no deck e descendo para a água; em voo, fendas visíveis atrás e o pano mexendo.

## Equipe da plataforma do parasail (v0.75.5)

- Sim (`Parasail.step`): na plataforma e engatado, o velame fica em 25 % (a equipe o abre em leque) e só vai para 60 %
  com a corda acima de 150 N. Visual (`ParasailVisual`): dois ajudantes (`psCrew0/1`, `buildPassenger`) em pé atrás da
  pessoa, de frente para o velame, braços para cima na borda; o velame em leque (eixo para trás e um pouco para cima,
  boca a 2,1 m do deck, escala 0,5) passa para a posição de enchimento conforme `tension/800`; com a corda puxando os
  ajudantes soltam (braços baixos, de frente para o lago). Guarda-corpo removido; placa a 12 m da ponta.
- Navegador: parado engatado → velame em leque nas mãos da equipe; a 50 % → corda 3,4 kN, equipe solta, velame
  enchendo, "DECOLOU!".

## Fundo do píer do parasail e velame na plataforma (v0.75.4)

- `PARASAIL_BASIN` {cx 160, cz −190, hx 50, hz 50, blend 14} (antes 165/−200/24/40/8) e `PARASAIL_PIER_X` = 165 (o píer
  não mudou de lugar). Medido por script antes: −1,0 m em x = 135 (entre as bacias) e −0,8 a leste; depois ≤ −2,3 m
  em toda a frente dos dois píeres. Critério novo: fundo mais raso entre os píeres, na frente das pontas = −2,29 m.
- `ParasailVisual`: com `state` "pier" e `infl` ≥ 0,3 o eixo do velame é (para trás 0,45; para cima 0,9) e o centro sobe
  até a borda ficar ≥ 0,4 m acima do deck; com `infl` < 0,3 ele é desenhado como o fardo dobrado. Navegador: velame em
  pé atrás da pessoa, livre da plataforma e do guarda-corpo.

## Referência da câmera: 1ª pessoa na pessoa (v0.75.3)

- `main.ts`: no cockpit do barco, com o piloto em `boat.swimmers` (seat "helm"), `cam.update` recebe a posição dele
  (+0,32 m) e o rumo do nado, com `head0` = zero; na 1ª pessoa da boia com `tube.rider` ≠ "tube", a câmera usa
  `riderPos` (+0,3 na água, +0,5 subindo, +1,6 em pé no píer) e `riderYaw`. A 3ª pessoa continua no barco/equipamento.
  Navegador: lancha virada em cockpit → câmera em (16,4; 0,22; −214,0), piloto em (16,4; −0,10; −214,0).

## Cordas visíveis e câmera ao virar (v0.75.2)

- `presentation/ropeTube.ts` (`RopeTube`): tubo de 14 pontos e 6 lados atualizado por instância, raio por ponto
  = max(raio real, 0,0016 × distância até a câmera), barriga parabólica (`sag`) limitada pela água, material com
  emissão (amarelo na boia, laranja no parasail). Substitui as `LinesMesh` de 1 px. Navegador: parasail a 15 m em 1ª
  pessoa, a corda sai do peito e chega à popa; na externa do barco ela sobe da popa até sair do quadro.
- Barco virado / piloto na água: a câmera não é mais forçada para a externa (era o `else if (cam.mode === "cockpit")`
  no laço das pessoas, que também tirava a 1ª pessoa do equipamento). Navegador: cockpit → virou (1 pessoa na água)
  → continuou cockpit.

## Câmera trava onde foi deixada (v0.75.1)

- `BoatCamera`: sem o retorno automático por tempo parado (`idle` saiu). O arraste marca `moved` (> 5 px); um
  `pointerup` no canvas sem `moved` liga `returning`, que leva `orbitYaw`/`orbitPitch` a 0 (k = 1 − e^(−4·dt), yaw
  normalizado para voltar pelo lado mais curto). Arrastar de novo cancela a volta. Navegador: 1,8 rad parado por 6 s;
  clique → 0,000 em 2,5 s.

## Câmera: zoom na roda e câmera no equipamento rebocado (v0.75)

- **Roda do mouse** (`BoatCamera.zoom`, 0,35–4, `wheel` no canvas com `preventDefault`): na externa multiplica a
  distância (e a altura por zoom^0,8); no cockpit o campo de visão (1,15 × zoom^0,6, 0,35–1,6 rad). Não volta sozinho.
- **C com a boia ou o parasail engatado** (`camEquip`, `towedEquip`, `camToBoat` em `main.ts`): 3ª barco → 1ª barco →
  3ª equipamento → 1ª equipamento → 3ª barco. Sem nada engatado o C continua externa ↔ cockpit. A 3ª pessoa do
  equipamento usa a mesma câmera de perseguição com o rumo do equipamento (a boia e o parasail apontam para a corda,
  então a câmera fica atrás deles olhando para o barco); a 1ª usa `cam.update(..., head0)` com os olhos de quem vai
  nele (o parasail inclina a vista para o barco) e esconde a cabeça dele (`setRiderHead`). Corda solta, carro ou
  carretinha: volta para a 3ª do barco. HUD: BOIA/PARASAIL (3ª)/(1ª).
- **Navegador**: parasail a 15–19 m, C C → PARASAIL (3ª) (velame em cima, linhas, a pessoa e o barco à frente), C →
  PARASAIL (1ª) (o barco lá embaixo com a esteira), C → EXTERNA do barco; 5 cliques da roda → zoom 1,82.

## Pórtico guardado e câmera do mouse (v0.74.1)

- O pórtico "EM BREVE" na saída do cânion para o mar foi **guardado**: `START_GATE` = false em
  `presentation/mooring.ts` (true monta de novo, com o aviso no `main.ts`). Navegador: 0 malhas do pórtico na cena.
- **Câmera do mouse** (`BoatCamera` em `cameras.ts`): o "arrastando" ficava preso quando o botão era solto fora da
  janela ou o `pointerup` não chegava ao `window`, e a câmera só voltava sozinha depois de outro clique. Agora o
  arraste termina com `pointerup`/`pointercancel` na fase de captura, `blur`, `lostpointercapture` ou, no próximo
  movimento, se `e.buttons === 0`. Navegador: arrastando e soltando em cima do HUD, `dragging` = false e a câmera voltou
  de 3,0 rad para 0,01 rad em 4 s (58 fps).

## Parasail, lago 3× maior, cânion até o mar, pátio e boia (v0.74)

- **Parasail** (`sim/parasail.ts`, `Parasail`/`PARASAIL`; visual `presentation/parasailVis.ts`). Píer em x = 165, com
  deck a 1,3 m, plataforma de decolagem azul na ponta, biruta e bacia dragada (`PARASAIL_BASIN`, que vai até
  z ≈ −160: na frente do píer havia um banco de 1,5 m). Quem voa é um ponto de 98 kg (pessoa, cadeirinha e velame).
  - **Forças**: peso; velame de 38 m² com sustentação CL 1,0 (perpendicular ao vento relativo, no plano vertical) e
    arrasto CD 0,2 + 0,8 × `infl`, as duas × o quanto ele está aberto. `infl` abre em 0,8 s com vento relativo
    > 3 m/s, devagar (2,5 s) quando sai da água rebocado a > 4,5 m/s, e murcha em 1,5 s. Na água: colete, "esqui" da
    pessoa puxada e o velame murcho como âncora d'água. Apoio com atrito no deck e no chão.
  - **Corda**: 45 m, mola só de tração (2,5 kN/m + 300 N·s/m), presa na popa (`TowTube.towLocal`), com a reação no
    barco por `externalForces`.
  - Decola acima de ~23 km/h (`√(m·g / (½ρ·S·CL))`); no píer a equipe segura o velame meio aberto (`infl` 0,6).
  - **Medido** (`node tests/debug-parasail.ts`): AR-6 a 50 % → 31–32 km/h, altura 19 m, corda 1,9 kN (pico de 3,9 kN
    ao esticar); a toda → 46 km/h, 28 m, 4,6 kN. Rebocando, a lancha anda 26 km/h mais devagar. Solto no ar, desce a
    3,9 m/s e toca a água a −3,9 m/s. A 12 % (9 km/h) a corda arrasta a pessoa da plataforma para a água, o velame
    murcha; acelerando a toda, decola de novo da água.
  - **G** (mesma ação `tube`): solta o que estiver engatado, ou engata o parasail ou a boia, o que estiver perto (uma
    atividade por vez). Soltando com a pessoa na plataforma, ou na água perto e devagar, ela volta a esperar; na água a
    até 40 m do píer ela nada até ele (1,1 m/s) e sobe. Chip `#h-para` no HUD; R, troca de barco e ir para o carro
    devolvem o parasail à plataforma.
- **Cânion até o mar**: `RIVER.z1` 760 → 1720 (a costa do `OCEAN` começa em z ≈ 1580). Saíram a cachoeira (`FALLS`,
  `FALLS_CURRENT`, o paredão em `buildWorld`, `buildWaterfall`, o som). A correnteza agora corre do lago para o mar
  (`RIVER_CURRENT` vz +1,0). Balizamento a cada 120 m (13 pares). O pórtico de largada "EM BREVE" fica na saída para
  o mar (`CANYON_END`).
- **Lago 3,2× maior**: quatro lobos novos em `LAKE_LOBES` (NE, NO, SE, SO); o cânion passa entre os dois do norte.
  Água do lago (sem o cânion e o mar): 1,35 → 4,32 km².
- **Pátio do posto**: `LOT` 76 × 50 → 92 × 68 m (a borda leste, onde a estrada chega, e a borda norte não mudaram); 8
  vagas de 4,1 m (antes 2,85); a cobertura do posto 4 m mais ao norte (5 m de folga até a última vaga).
- **Boia mais difícil de cair**: `fallLatG` 0,85 → 1,2 g, `fallLatT` 0,25 → 0,4 s, pico 1,4× → 1,5× (1,8 g),
  `fallLandV` 3,2 → 4,2 m/s, `fallJerkN` 5,2 → 7 kN. Volante todo a 60 % ela aguenta (1,0 g); a toda ela cai (3,3 g).
- **Boia mais bonita**: vinil brilhante com a saia de baixo escura e uma faixa clara, capa do assento com gomos e
  estrela (canvas, sem marca), costura, 6 alças de fita com punho acolchoado, argola em D de inox, válvula; spray
  dos lados planando; a pessoa segura as duas alças da frente.
- **Navegador**: decolagem da plataforma com a lancha a 50 % ("DECOLOU!", chip "NO AR · 17 m · 31 km/h · corda 1938 N"),
  velame com gomos e 12 linhas até a borda, pátio novo visto de cima, a foz do cânion aberta para o mar.

## Desempenho: reflexo, sombra e física da esteira (v0.73.1)

- Relato do usuário: às vezes o jogo fica bem lento com muitos elementos ao mesmo tempo. **Medição** (Chrome, WebGL2,
  qualidade média, 1569×1304, no píer): 27 fps, quadro 35 ms; CPU: render 2,6 ms, reflexo+sombra 6,9, seleção de
  malhas 2,4, lógica 1,2. Desligando um efeito por vez: **sem reflexo 41 fps**, sem sombras 33, sem partículas 28, metade
  da resolução 29 — o gargalo não era o número de pixels, era desenhar a cena inteira (3109 malhas) em várias passadas.
- **Reflexo, sombra e profundidade** (`setRenderLists` em `main.ts`, refeita no `activate`): só o barco ativo (malhas,
  pessoas, carretinha), os píeres, o terreno, as árvores e a boia. Antes: tudo, inclusive os 7 conjuntos estacionados, a
  frota de exposição e o posto. Resultado no mesmo ponto: **~56 fps** (quadro 15,6 ms; reflexo+sombra 1,8 ms de CPU).
  Rebocando a boia em curva (~1500 partículas): 40–51 fps. O reflexo continua mostrando o barco e o píer.
- **Física da esteira** (`WakeField` em `sim/wake.ts`): cada consulta de altura percorria todos os trechos do histórico
  (até ~900 amostras × 6 cristas) dentro de caixas que, com as cristas velhas abertas por >100 m, cobriam quase tudo.
  Medido no Node com a lancha fazendo curvas por cima da própria esteira: **5,9 ms por passo** (2 passos por quadro).
  Agora um **índice espacial** (células de 6 m, só num raio de 70 m do barco — casco, boia e quem nada; refeito a cada
  0,1 s com a caixa de cada trecho ampliada para onde ele vai até a próxima reconstrução) e a MESMA conta por trecho:
  diferença máxima para o método antigo 0,000 mm em 4000 pontos; passo 0,16 ms; reconstrução 1,2 ms a cada 0,1 s.
  Fora dos 70 m a esteira não é sentida (só as poitas distantes, sem efeito visível).
- **Passos por quadro**: `MAX_SUBSTEPS` 10 → 5, e o laço do carro (que não tinha limite) também limitado — passando
  disso o jogo fica um instante em câmera lenta em vez de tentar alcançar (a "espiral" de quadros cada vez mais lentos).
- **Medidor**: F3 mostra render, reflexo+sombra e chamadas de desenho; `__perf()` no console devolve tudo (FPS, quadro,
  render, alvos de render, seleção de malhas, física, lógica, malhas ativas/na cena, partículas vivas). O contador de
  chamadas de desenho do Babylon fica em 0 no WebGL2 deste navegador.
- Testado e descartado: congelar a matriz do cenário estático (píeres, posto, frota) não mudou a seleção de malhas
  (2,9 ms) — o grosso são os barcos estacionados. Próximos passos possíveis: juntar por material as malhas dos barcos
  estacionados (são só cenário) e reduzir o reflexo a cada 2 quadros em celular.

## Primeira atividade: boia rebocada (v0.73)

- **Píer da boia** (`activityPierLayout`/`ACTIVITY_BASIN` em `sim/world.ts`; colisor no `buildWorld`; visual em
  `presentation/towTubeVis.ts`): píer flutuante baixo (28 m, deck a 0,55 m) em x = 100, 100 m a leste do píer principal,
  com bacia dragada de 2,3 m (a margem ali tinha 0,8 m a 20 m da costa). Placa de duas faces, boias de reserva no suporte.
- **Física** (`sim/towTube.ts`, `TowTube`, sem Babylon): boia de 12 kg + 80 kg da pessoa, raio 0,8 m, volume 0,42 m³.
  Forças: peso; empuxo pela parte submersa + amortecimento vertical; planeio (14 N/(m/s)² — ela "sobe" na água);
  arrasto da água (35 N·s/m + 6,5 N·s²/m², redonda: desliza de lado quase como para a frente — é a chicotada) e do ar.
  **Corda**: 16 m, mola só de tração (3,5 kN/m + 450 N·s/m), presa na popa (`TowTube.towLocal`: centro do espelho na
  altura da borda); a reação vai para o barco por `Speedboat.externalForces`. A boia aponta para a corda.
- **Queda** (`fall`): aceleração lateral suavizada (0,2 s) acima de 0,85 g por 0,25 s ou pico de 1,2 g ("curva");
  aterrissagem com velocidade vertical < −3,2 m/s depois de voar ("pulo"); tensão > 5,2 kN ("tranco" — arrancada a
  pleno com a corda frouxa). A pessoa sai para fora da curva com 55 % da velocidade da boia; a água a freia; quando a
  boia está devagar (< 1,5 m/s) ela nada a 1,1 m/s até a boia e, perto e com a boia < 1 m/s, sobe em 2,2 s.
- **Engatar/soltar** (tecla G, ação `tube`): engata com o veículo devagar (< 1,5 m/s) e a popa a < 12 m da boia
  amarrada (ou < 8 m da boia solta); no píer a pessoa desce para a boia. Soltando a < 10 m do ponto de amarração e
  devagar, a boia volta a ser amarrada e a pessoa sobe no píer (`dock`); longe, a boia fica solta com a pessoa.
  Trocar de barco, R e ir para o carro com o barco preso devolvem a boia ao píer. Qualquer veículo engata.
- **Calibração** (`node tests/debug-boia.ts [acelerador] [volante]`): AR-6 a 60 %: 51 km/h com a boia (63 sozinha),
  corda 930 N (pico de 4,2 kN ao esticar), curva com volante 0,6: 0,78 g (aguenta); volante todo: chicotada > 1,2 g
  (cai); a 80 % a boia voa 1,8 s sobre as marolas e o tranco inicial derruba.
- **Navegador**: engate no píer (pessoa sentada na boia, corda até a popa), reboque a 62 km/h (1,3 kN), queda numa
  curva fechada, a pessoa nadou ~30 m e subiu, desengate no píer (ela em pé no píer, boia amarrada). Chip da boia no
  topo do HUD (laranja; vermelho quando caiu) e o botão G na barra de atalhos.

## Anfíbio AR-A: ailerons no bordo de fuga (v0.72.1)

- Pedido do usuário: arrumar a posição dos ailerons. Eram caixas retas no último quarto da corda, DENTRO da asa (o perfil
  tem 16 cm de espessura): só a parte que furava o extradorso aparecia, como uma faixa no meio, e sem o diedro. Agora
  `amAileronBase` fica no bordo de fuga, inclinado com o diedro (`atan(DIH)`), e o aileron (0,3 m de corda) gira em
  torno dele, com a linha da dobradiça em cinza. Conferido no navegador (as duas asas, D apertado).

## Anfíbio AR-A — avião anfíbio leve de asa alta (v0.72)

- **Oitava embarcação** (`AMPHIB` em `sim/params.ts`, `VesselKind` "anfibio", `?barco=anfibio`, no menu entre o
  ekranoplano e a AR-6): 7 m, vazio 510 kg, 2 lugares lado a lado (piloto à esquerda), asa alta de 10,6 m (2 × 6,55 m²,
  CLα 4,8, incidência 3°, estol 18°, diedro efetivo 20° — inclui o efeito da asa alta), estabilizador cruciforme
  2,9 m² (−10°, profundor ±12°), deriva 0,9 m², boxer de 100 hp com injeção (LANE A/B, 2 bombas), redução 2,43, hélice
  pusher de 3 pás (2,4 kN estáticos). Usa as mesmas placas de `sim/wing.ts` do AR-W; o efeito solo é fraco
  (`groundGain` 0,35) e ele voa fora dele.
- **Casco com degrau**: os pontos de flutuação de trás ficam 25 cm acima da quilha (o "afterbody" sobe). Com eles na
  quilha, o casco segurava o pitch em ~1° e o profundor não conseguia rodar o avião na água (não decolava em água
  calma). Agora o manche puxado levanta o nariz a ~11° embalado.
- **Calibração** (`node tests/debug-anfibio.ts [manche_decolagem] [manche_cruzeiro] [pessoas]`): 2 pessoas, ondas 0,35 —
  decola em 12,8 s a 70 km/h (rodando a ~90 km/h com o manche a 0,6); com o manche neutro e a manete a pleno sobe
  ~4 m/s a 115 km/h (100 m em 60 s); 75 % de manete: 113 km/h subindo devagar; motor cortado a ~150 m: plana ~60 s e
  toca a água a −2 m/s, sem avaria. Aileron todo: ~36°/s.
- **Estabilidade lateral e o nivelador (LVL)**: o aileron comanda a TAXA de rolagem; sem derrapagem o diedro não traz
  as asas de volta. Simétrico (2 pessoas) o avião é estável em espiral (de 30° volta a 0° em ~20 s com diedro 15–25° e
  deriva 0,9 — grade medida); com o piloto sozinho à esquerda (260 N·m de momento de rolagem) ele vai para uma espiral
  de ~68° em ~30 s — um compensador de aileron fixo não resolve (sensível demais à velocidade). Solução, como em aviões
  leves modernos: **nivelador de asas** (`wing.leveler` {kBank 1,2, kRate 0,6, max 0,25}; `Speedboat.levelerOn`, chave
  NIVELADOR no Y, ligada na largada): no ar, com o manche lateral solto (|roll| < 0,05), mexe nos ailerons (servo de
  0,25 s, autoridade 25 %). Com ele: piloto sozinho, 40 s sem mexer → 2,3° de inclinação.
- **Correções gerais**: (1) inclinar no ar não é emborcar — `updateCapsize` ignora a aeronave no ar (`telemetry.airborne`);
  antes, 75° de inclinação cortavam o motor e jogariam as pessoas fora em pleno voo; (2) `wingH` usava 90 m como "sem
  leitura" e voltava a 0 acima disso — o "voando" apagava a 120 m; (3) os cabos do píer saem do flutuador de cada
  aeronave (sponson no AR-A). Telemetria nova: `altitude`, `vsi`, `leveler`.
- **Jogo**: HUD `plane` (ALTITUDE 0–600 m, VARIÔMETRO ±6 m/s, luz VOANDO/ESTOL, barra COMPENS.); comandos de avião
  (`flightMode`, os mesmos do AR-W); painel Y da injeção + NIVELADOR; asa dobra para trás na raiz (`setFolded`) na
  carretinha e no pátio, que passou a **8 vagas de 2,85 m** (vaga 7 = AR-A). Navegador: decolagem pelo teclado a
  ~98 km/h, subida estável, HUD e Y conferidos; inglês sem textos faltando.
- Critérios (grupo "anfíbio", 24): flutuação, decolagem, subida, voo fora do efeito solo, degrau, LVL ligado/desligado,
  ailerons (inclina e vira à direita; no ar não emborca, motor segue), puxar e soltar a 15 m (mín. 11 m), planeio e pouso,
  estol, partida a frio, vaga do píer, carretinha.

## Força ×1…×5 na tecla * (v0.71.2)

- Cada `*` (ação `powerMult`) sobe `Speedboat.powerMult` = `TowRig.powerMult`: ×1 → ×2 → ×3 → ×4 → ×5 → ×1; chip
  FORÇA ×N (oculto em ×1). Critérios: o empuxo no mesmo instante segue ×2, ×3 e ×5 (2,000 / 3,000 / 5,000); os de ×4
  continuam. No navegador: toques sucessivos mostram ×2, ×3, ×4, ×5, normal.

## Oceano em volta do mundo (v0.71.1)

- Relato do usuário: saindo das fronteiras há um mar infinito, mas o barco ficava "flutuando". Causa: a água visual
  (`WaterVisual`) segue a câmera e não acaba, enquanto o `groundHeight` da física continuava com os morros fora da
  malha do terreno (x ∈ [−1800, 1800], z ∈ [−1600, 2000]) — o casco apoiava num chão invisível acima da água.
- `OCEAN` em `sim/world.ts`: no `baseGround`, entre 420 m e 60 m da borda da malha o relevo desce até −30 m
  (smoothstep), e fora dela é sempre −30 m. O terreno visual (que usa o mesmo `groundHeight`) mostra a costa descendo
  numa praia até o mar; a água de Gerstner, o vento, a esteira e a física do casco são os mesmos em qualquer lugar.
- O lago ampliado fica a ≥ 670 m da borda (lobo leste até x ≈ 1130; oeste até x ≈ −1120): lago, rio, cânion, rampa,
  estrada e pátio não mudam (todos os critérios anteriores passam).
- Critérios (grupo "oceano"): fundo a −30 m a 5 km e na diagonal; na borda já é mar; o centro do lago igual (−7 m);
  a AR-6 parada a x = 2600 m fica na mesma altura que no lago (Δ 0,000 m), com 30 m de fundo, e anda 78 km/h a toda.
  No navegador: a AR-6 a x = 2100 m boia com 30 m de fundo, e a costa do mundo aparece no horizonte.

## Modo de teste "força ×4" (v0.71)

- Tecla `*` (teclado numérico ou Shift+8, ação `power4x`) liga/desliga; chip FORÇA ×4 no topo.
- `Speedboat.powerMult` (estático, vale para todas as embarcações) multiplica o **empuxo de propulsão** no ponto da
  hélice/bocal, depois de imersão, cavitação e avaria — continua sendo força (regra do GDD); velocidade, trim e
  capotagem saem da física. O vento da hélice nos lemes de ar (airboat, AR-W) acompanha.
- `TowRig.powerMult` multiplica a tração do carro/caminhonete; o limite de velocidade sobe com √mult (2× com ×4),
  já que o arrasto do ar cresce com v².
- Medido com ×4 (`test:sim`, grupo "força ×4", e um levantamento a 25 s): AR-6 a meio acelerador 0→30 em 1,4 s e
  94 km/h; **a pleno, AR-6 (2,4 s), AR-3 (1,5 s) e AR-9 (3,1 s) empinam a 87–90° e capotam de ré** — o empuxo baixo na
  popa vira um binário enorme; é o resultado da física e está registrado como critério. AR-10 196 km/h, AR-J 139,
  AR-P 150, AR-W 204 km/h (a meio, 183). Carro: velocidade final 2,0× a normal.

## Ekranoplano AR-W: ailerons além do estol e compensador no HUD (v0.70.2)

- Relato do usuário: "mais alto, D inclina tudo para a esquerda e A para a direita". Reproduzido no Node: com o manche
  a 0,4 (asa a 2,4 m, α 12,6°) o aileron quase não comandava (±1,7°) e a 0,8 (α 15,9°, além do estol de 12°) invertia
  (D → −8,4° de roll). Causa: o comando somava ao **ângulo de ataque** da meia-asa, e o aileron que desce levava a
  asa dele para além do estol, perdendo sustentação.
- Correção (`panelForce` em `sim/wing.ts`): superfície de comando = **mudança de curvatura**, ΔCL = CLα·τ·δ somado à
  curva da placa (como um flap), × (1 − 0,4·estolada). O ângulo de ataque da placa não muda com o comando (o aviso de
  estol e o `aoaDeg` ficam só com a atitude). Depois: manche 0 → ±21,6°, 0,4 → ±34,2°, 0,8 → ±24,0° de roll em 2 s,
  sempre para o lado certo. O voo de cruzeiro não mudou (todos os critérios anteriores passam).
- **Compensador no HUD**: a barra de trim volta no AR-W como **COMPENS.** (`elevTrim`, −100…+100 %; em cima = nariz
  para cima). O subtítulo do relógio ALTURA mostra o profundor efetivo (compensação + manche).
- Visual do profundor estava invertido (puxando, o bordo de fuga descia): `rotation.x = +elevator·0,3`, conferido no
  navegador (S → o bordo de fuga sobe). Ailerons e manche conferidos (D: o aileron direito sobe, o esquerdo desce).

## Ekranoplano AR-W: comandos de avião e a água sob a asa (v0.70.1)

- **Comandos** (`InputManager.flightMode`, só no AR-W): **↑/↓** = manete de potência que fica onde parar (o painel do Y
  e o touch também a movem); **W/S** = manche (W nariz para baixo, S para cima; volta ao centro ao soltar) →
  `VehicleInput.pitch`, somado à compensação do profundor (**E/Q**, `elevTrim`); **A/D** = ailerons →
  `VehicleInput.roll`; **&lt; &gt;** (vírgula/ponto) ou **← →** = leme → `steering`. Gamepad: analógico esquerdo =
  manche, direito X = leme, RT/LT = manete. Na sim as superfícies andam até o comando em ~0,15 s; sem `roll` (testes
  antigos, touch) os ailerons seguem a direção. Telemetria `elevator` (efetivo), `elevTrim`, `aileron`.
- **Esteira** (`sim/wake.ts`): cada amostra guarda `wet` = contato do casco com a água (fração de pontos molhados × 6,
  suavizada: sobe em 0,08 s, cai em 0,3 s). A onda (`armEnvelope`) é × max(wet; 0,12·air) — também na física — e a
  espuma do casco, da hélice e da crista é × wet. Voando, a onda cai para ~9 % da que o casco faria.
- **Colchão de ar** (`air` 0..1 = asa abaixo de ~3,5 m, acima de ~12 m/s): no mapa da esteira uma faixa encrespada
  da largura da asa e duas linhas de espuma fina com ondinhas alternadas nas pontas (os vórtices riscando a água,
  que se abrem com a idade); nas partículas, névoa arrancada da água ao longo do bordo de fuga (`airSpray`, com
  `startPositionFunction` na linha da asa). O vento da hélice no ar só levanta água com ela a menos de ~1,4–2,6 m da
  superfície (`nearSurf`).
- Conferido no navegador (lobo leste do lago): decolando, os rastros das pontas e a névoa aparecem sem a espuma do
  casco; a 125 km/h a asa a ~0,4 m.

## Ekranoplano AR-W — asa com efeito solo (v0.70)

- **Sétima embarcação** (`WIG` em `sim/params.ts`, `VesselKind` "wig", `?barco=wig`, no menu entre o bote e a AR-6
  pela potência): casco de planeio de 7 m (fibra, fundo em V com degrau), 2 pessoas em tandem sob a capota, asa baixa
  de **delta invertido** de 7 m com **flutuadores** nas pontas e ailerons, **cauda em T** (estabilizador + profundor no
  alto, fora do efeito solo; deriva + leme no vento da hélice), hélice pusher de 3 pás (~1,7 m) num pilone, com redução
  de 2,43. Massa seca 520 kg.
- **Aerodinâmica** (`sim/wing.ts`, sem Babylon): cada superfície é uma placa (`WingPanel`: área, corda, CLα,
  incidência, estol, cd0, alongamento) e a força vem do **vento relativo no ponto da placa** (velocidade do ponto com
  ω×r, menos o vento) — o amortecimento de arfagem, rolagem e guinada sai da física. **Efeito solo** nas meias-asas
  (cada uma pela altura do SEU bordo de fuga): sustentação × `1 + 2,2·exp(−h / (0,55·corda))`, arrasto induzido ×
  φ(h) de McCormick. **Efeito solo dinâmico**: ΔCL = −10·(ḣ/V)·(kL − 1) — aproximando-se da água o ar preso sustenta
  mais; sem esse termo a altura "golfinhava" (oscilação de ~4 s que crescia até 6 m). **Estol** suave para a placa
  plana. Ailerons no mesmo comando da direção (5°); profundor pela compensação (E/Q, ±16°, fica onde o piloto deixa).
  Flutuadores: esfera com empuxo pela fração submersa, arrasto e amortecimento vertical. Com a asa **dobrada**
  (`wingFolded`: carretinha/pátio) não há sustentação nem flutuadores.
- **Por que não voa alto**: a asa é pequena (8 m²) e de alongamento baixo. Longe da água (kL → 1) o ângulo de ataque
  que o profundor alcança não sustenta o peso — o barco desce sozinho. Não existe teto artificial.
- **Motor** (`params.efi`): boxer 4 cilindros **turbo com injeção eletrônica** (141 hp a 5800 rpm, lenta 1700),
  cabeçotes a líquido, duas centrais **LANE A/B** (cada uma injeta e acende; uma só = −2 % de força; nenhuma = o
  motor para), **duas bombas elétricas** (a pressão sobe a 3 bar em ~1 s; uma basta; sem nenhuma cai e o motor apaga
  abaixo de 1 bar). Precisa de energia para dar partida (os geradores do motor seguram depois). P = LANE A e B,
  bombas 1 e 2, autoteste e arranque; P de novo = desliga tudo. Turbo no relógio do compressor (0,7 bar).
- **Visual** (`presentation/wigMesh.ts`): casco branco com faixa azul, capota de acrílico, asa com perfil, flutuadores,
  ailerons, profundor e leme pela telemetria, nacele com os cilindros, radiador e o escape do turbo, hélice de 3 pás. As
  partes externas da asa **dobram para cima** nas dobradiças (`setFolded`/`snapFold`) ao prender na carretinha e no
  pátio; desdobram ao soltar a cinta na água.
- **Jogo**: HUD com TURBO, ALTURA (altura da asa e o profundor em %) e a luz VOO (NA ÁGUA / EFEITO SOLO / FORA DO SOLO /
  ESTOL); painel Y com LANE A/B + START, BOMBA 1/2, chave geral, registro e luzes LANE A, LANE B, PRESS. COMB.,
  ALTERNADOR, ÓLEO, COMB. BAIXO; manete de mão (`LeverKind` "throttle"); som da hélice de 3 pás pela redução
  (`propBladeHz`) e o assobio do turbo. **Pátio com 7 vagas de 3,1 m** (vaga 6 = o AR-W). **Vaga do píer** pela
  meia-envergadura (`halfWidth` em `sim/mooring.ts`; o flutuador fica a 0,8 m dos pilares — encostado, a asa raspava
  neles e girava o barco, conferido no navegador).
- **Calibração** (`node tests/debug-wig.ts [profundor]`): só o piloto, decola em 9,7 s a 83 km/h; a pleno com o
  profundor neutro 148 km/h, asa a 1,4–1,9 m, pitch 3,6° (variação 0,3°); 5400 rpm, turbo 0,61 bar, 38 L/h; curva no
  ar 5°/s inclinando 14°; motor cortado em voo pousa em ~6,5 s sem avaria. Com 2 pessoas decola em ~12 s.
- **Navegador** (Chrome, `?barco=wig`): visual conferido no píer e no pátio (asa dobrada); P liga (3,0 bar); solto,
  sai reto e decola a ~104 km/h com a asa a ~0,4 m; painel Y e HUD conferidos; inglês sem textos faltando.

## Lancha pantaneira AR-P: sem âncora e luz de IGNIÇÃO (v0.69.3)

- **`params.noAnchor`**: a lancha pantaneira não leva âncora — a sim ignora `input.anchor` (+ / − não fazem nada), o
  visual esconde a âncora da proa (`boatGear.ts`) e a ajuda/atalhos não citam âncora. Critério novo: segurar + não
  lança cabo (0,0 m).
- Luz **IGNIÇÃO** do Y: acende com a ignição ligada e o motor **parado** (magnetos "quentes" = atenção) e apaga com o
  motor funcionando ("cockpit escuro"). Conferido no navegador: autoteste = IGNIÇÃO + ALTERNADOR + ÓLEO; ligado =
  tudo apagado; desligado pelo P (magnetos OFF) = tudo apagado.

## Lancha pantaneira AR-P: motor de avião completo (v0.69.2)

- **`params.aircraft`** (`boat.ts`): **magnetos** (`setMagnetos` OFF/R/L/BOTH; ignição independente da bateria; um só
  = `magDrop` 5,5 % — 103 rpm a menos a pleno no teste; OFF com o motor ligado = para, `stall "magnetos"`); **mistura**
  (`setMixture` 0..1: força × [pico +2 % em 0,8; pobre perde, 0,3 ≈ −25 %], consumo × (0,55 + 0,45·m), < 0,15 = CORTE
  apaga, `stall "mixture"`; só pega com ≥ 0,5); **primer** (`primeStroke`: frio < 40 °C sem 2 bombadas precisa de +25
  voltas no arranque — com a partida automática de 4 s não pega; > 6 bombadas, ou > 3 quente = AFOGADO, não pega; girando
  o arranque sai 0,08 bombada por volta; evapora em ~1,5 min). `startFail` novos: "prime", "flooded", "lean", "magnetos".
- **P** faz a sequência do piloto: mistura RICA, primer (3) se frio, magnetos BOTH e arranque; desligar = magnetos OFF.
  A largada (`resetBoat`) é com o motor frio (24 °C), magnetos OFF, mistura rica, sem primer.
- **Painel Y** (`SystemsPanelCaps.aircraft`): chave rotativa dos MAGNETOS (OFF · R · L · BOTH · START com mola) e o
  PRIMER (êmbolo, cada clique = uma bombada) na PARTIDA; alavanca de MISTURA (punho vermelho, RICA ↔ CORTE) ao lado do
  pedal; sem botão TESTE (as 6 luzes de aviso ficam).
- **Sem trim** (`trimMode: "none"`: E/Q e o botão não fazem nada nem puxam corrente). **HUD** sem âncora, marcha (nem no
  velocímetro), calado e trim (`HudOpts.hide`).
- Conferido no navegador: HUD só com ACEL e PROF; partida pelo painel com 3 bombadas, BOTH e START segurado → pegou.

## Lancha pantaneira AR-P: lemes, piso e luzes de aviso (v0.69.1)

- **2 lemes de ar** (eram 3), um pouco maiores; a física dos lemes não muda (a força total vem do `airProp`).
- **"Água dentro do casco o tempo todo"**: o porão estava seco (0 L medidos parado, a toda, em curva e na lenta) —
  era visual: o piso (`AIR_FLOOR` −0,27) ficava ABAIXO da linha d'água (−0,23 parado e lotado), então a superfície
  da água aparecia por cima dele. O piso agora fica sobre 4 longarinas a −0,12 e a tampa só de profundidade logo acima
  dele esconde a água dentro do casco. Conferido no navegador andando: casco seco.
- **Luzes de aviso no Y** (`SystemsPanelCaps.annunciators`, como as da AR-10; "cockpit escuro"): IGNIÇÃO (chave
  ligada), PARTIDA (arranque), ALTERNADOR (sem carga: motor parado com a chave ligada, ou falha), ÓLEO (pressão baixa:
  motor parado com a chave ligada), TEMP CAB. (cabeçote quente; pisca na proteção), COMB. BAIXO (reserva; vermelha
  sem combustível) + botão **TESTE** (todas acesas e o alarme). As lâmpadas ficam acesas até ~6 V (esmaecem no
  arranque, não apagam). Conferido no navegador: desligado = apagadas; autoteste = IGNIÇÃO + ALTERNADOR + ÓLEO;
  arranque = + PARTIDA; ligado = só IGNIÇÃO; TESTE = todas.
- **Bateria 50 Ah e arranque com redução de 120 A** (eram 35 Ah / 150 A): na largada (bateria a 60 %) o arranque
  girava fraco e o motor não pegava. Agora pega em 2,2 s a 60 % e em 2,8 s a 40 %; a 25 % fica fraca, como nos outros.
  Critério novo "largada (bateria a 60 %)".

## Lancha pantaneira AR-P — airboat (v0.69)

- **Sexta embarcação** (`AIRBOAT` em `sim/params.ts`, `?barco=airboat`, no menu entre a AR-6 e a AR-J pela potência):
  casco chato de alumínio de 4,9 × 2,4 m, seca 650 kg, até 3 pessoas (piloto num **banco alto** no centro, 2
  passageiros no banco da frente), motor de avião de 6 cilindros opostos (~260 hp, **refrigerado a ar**, 800–2700 rpm)
  ligado direto a uma **hélice pusher de 2 pás (~1,9 m)** numa gaiola, e **3 lemes de ar** comandados por um bastão.
  Tanque de 80 L de gasolina de aviação (começa com 10 L, temporário).
- **Física `params.airProp`** (`boat.ts`): o empuxo da hélice no ar não depende de imersão (sem cavitação nem
  ventilação, funciona até no seco), sai **sempre para a frente** e é aplicado na altura do eixo (alto: a proa baixa
  ao acelerar). Os **lemes de ar** desviam o vento da hélice (`rudderWash` = 55 % do empuxo) mais o vento relativo
  (`rudderCdA`): sem acelerar quase não viram. **Sem embreagem nem ré**: a "marcha" fica sempre em F, a lenta já
  empurra (~4,5 km/h) e a partida não exige N. A tomada d'água não importa (refrigerado a ar).
- **Fundo chato**: pouca aderência lateral (derrapa nas curvas, ~3,6 m/s de lado a toda) e quase não deita; atrito do
  fundo no chão `groundMu` 0,38 (padrão 0,45): embalado, **passa por cima de barrancos de lama e capim** (12,6 s no
  seco no teste, avaria 2 %); no seco plano a toda anda ~30 km/h e para nas subidas.
- **Comandos**: W segurado = acelerador de pé (`InputManager.fixedForward`: sem F/N/R; S não faz nada); A/D = lemes.
  No Y: manete `pedal` (`levers.ts`), chave de ignição, bateria, registro e buzina; sem trim, sem bomba de porão, sem
  luzes (uso diurno).
- **Visual** (`presentation/airboatMesh.ts`): casco verde/camuflado com fundo de alumínio e proa em rampa, banco dos
  passageiros, banco alto com apoio de pés, bastão dos lemes e pedal animados, motor boxer de 6 cilindros com
  aletas, escapes e filtro, redução por correia até a hélice de madeira com pontas amarelas e disco de borrão, gaiola
  com anéis, longarinas e grade, 3 lemes que giram com a direção real.
- **Som**: o 6 cilindros procedural + o bater grave das pás (rpm/30 Hz) e o vento da hélice (`audio.airProp`).
- **Carretinha** grande na caminhonete (`smallTow` = não). O piloto automático de teste só encaixa com ~70 % de
  acelerador (hélice no ar empurra menos e o fundo chato arrasta na rampa). Pátio do posto com **6 vagas** de 3,6 m
  (5 conjuntos estacionados, a vaga 1 livre).
- **Calibração** (`node tests/debug-airboat.ts`): 88 km/h a toda (2434 rpm), 0→40 em 4,4 s, 70 L/h; lotada 83 km/h;
  curva a toda 11–16°/s derrapando, roll ≤ 3°; motor desligado não vira; a 50 % + lemes gira 20°/s quase parado.
- Na v0.69.0 não foi verificado no navegador (extensão desconectada); conferido na v0.69.1 (ver acima).

## Nado ainda mais rápido (v0.68.5)

- `Speedboat.SWIM_MS` = **1,1 m/s** (era 0,8) e a aproximação do lugar junto do casco a 1,0 × a distância. Medido:
  volta a bordo depois de pular parado em 3,3 s; pulando a 65 km/h, 6 s depois só a velocidade de nado (1,10 m/s);
  o barco deslizando ~80 m até parar, todos de volta em 84 s.

## Moto aquática: sem "cavitação" falsa devagar (v0.68.2)

- O que parecia cavitação era a **grade do jato ventilando** (som e fervura de hélice ventilando): em curva fechada
  saindo de meia velocidade a moto deitava 40–88° (`bankCoef` 1000 — quase virava) e a grade, rente ao fundo, saía
  da água. Medido no navegador antes: ventilação 0,00 na curva fechada com W.
- Correções: (1) a grade é alimentada enquanto o fundo do casco ali toca a água — imersão = smoothstep(−0,10; −0,02 m)
  da profundidade da grade (antes −0,03; +0,06): ela puxa a água colada no casco; só ventila com a popa no ar; (2)
  `bankCoef` 500. Agora: curva fechada a 60 % e 100 % de gatilho, roll 8,1° / 8,7°, 0,00 s ventilando, não vira; no
  ar o giro ainda dispara (7949 rpm) e o empuxo vai a 0.

## Nado mais rápido e partida em sequência (v0.68.1)

- Quem está na água nada até **~0,8 m/s** de colete (`Speedboat.SWIM_MS`; era 0,55). Ninguém sobe antes de 2,5 s na
  água (critério do teste "abandonar" passou a usar esse piso: com o nado mais rápido a volta caiu para 3,9 s).
- **P com dois ou mais motores**: depois do autoteste, um motor por vez — o seguinte só gira o arranque quando o
  anterior **pegou e rodou 2,5 s na lenta** (`STAGGER_S`, `EngineUnit.runT`, `waitsToCrank`). Se o anterior não pegar,
  o seguinte tenta mesmo assim. Aviso: "Motor de bombordo ligado — estabilizando na lenta; em seguida a partida no de
  boreste". Medido: AR-9 com os dois em 6,0 s (o 2º pega 3,7 s depois do 1º); a 60 % de bateria, 5,9 s. Na chave do
  painel o piloto continua decidindo (sem espera automática).

## Idioma: português e inglês (v0.68)

- O botão **English** do splash funciona: grava `aquarush.lang` e recarrega (a cena tem letreiros desenhados na
  carga). Também dá para forçar com `?lang=en` ou `?lang=pt`.
- **Uma camada só** (`src/platform/i18n.ts`): em inglês ela intercepta o que vai para a tela — `textContent`,
  `innerHTML`, `title`/`aria-label` (HUD, relógios SVG, painéis, manetes, chaves, avisos, menu, ajuda, F3) e o
  `fillText` do canvas (letreiros 3D) — e traduz pelo dicionário `src/platform/i18n.en.ts` (texto exato, padrões com
  `{}` para as partes variáveis, CAIXA ALTA automática e textos compostos por " · " / " — "). O código do jogo
  continua escrevendo em pt-BR; em português a camada nem é instalada.
- **Texto novo na interface** precisa da entrada no `i18n.en.ts`. Para achar o que falta: jogue em inglês e rode
  `__i18nMissing()` no console (lista os textos com cara de português que passaram sem tradução).
- A arte do splash tem o subtítulo em inglês em `public/splash-en.svg`.

## Moto aquática: caçamba do iBB e jato d'água no freio (v0.67.2)

- **Caçamba** (`jetskiMesh.ts`): concha em "C" (raio 0,115 m) articulada num eixo transversal acima da saída do
  bocal, com placas laterais, lábio de baixo, braços e pinos no bocal. O ângulo segue o estado REAL da caçamba
  (`telemetry.ibb`, não a manete): **FRENTE = 100 % aberta** (levantada, 1,75 rad), **NEUTRO = parcial** (0,8 rad, metade
  da saída coberta), **RÉ e FREIO = fechada** (envolve a saída por trás e por baixo).
- **Freando rápido** (`ibb = "brake"`, > 12 km/h, grade na água): o jato que bate na caçamba sobe numa **coluna d'água**
  atrás da popa (partículas próprias; taxa ∝ velocidade × giro, até ~1100/s; sobe a 5–11 m/s e herda metade da
  velocidade da moto). Verificado no navegador freando a ~90 km/h.

## Moto aquática: BOOST, freio iBB no S e luz do iBB (v0.67.1)

- **Compressor** (`params.supercharger.maxBar` 1,05): pressão ∝ (giro/máx)² × carga, com 0,25 s de atraso
  (`telemetry.boostBar`). Manômetro **BOOST bar** (verde até 1,1, vermelho acima de 1,2, leitura em psi) no HUD e a
  pressão na leitura da partida do Y. Medido: 1,04 bar a toda, 0,007 bar na lenta em N.
- **Freio iBB no teclado** (`InputManager.ibbMode`, só na moto): andando em F, **segurar S** puxa a alavanca do iBB —
  o comando vai para R com o giro subindo sozinho (até 85 % do S): a caçamba desce e freia; parada, dá ré. Soltar
  devolve a caçamba (F). **Toque curto** (< 0,25 s) = N, como o toque na alavanca real.
- **Luz do iBB** (`telemetry.ibb`: off / neutral / brake / reverse, pelo estado REAL da caçamba e pela velocidade):
  no HUD (`#g-ibb`) e ao lado da alavanca do iBB no Y (`LeverControls.setIbb`). Apagada = FRENTE, âmbar = NEUTRO ou
  RÉ, **vermelha piscando = FREIO**.

## Moto aquática AR-J — 300 hp com jato d'água (v0.67)

- **Quinta embarcação** (`JETSKI` em `sim/params.ts`, `?barco=jetski`, no menu entre a AR-6 e a AR-9 pela potência):
  3,45 m, seca 360 kg, até 3 pessoas **montadas** em fila (pose `straddle` em `pilot.ts`), motor de 3 cilindros com
  compressor de 300 hp ligado direto ao **rotor de um jato d'água**, tanque de 70 L (começa com 8 L, temporário).
- **Física do jato** (`params.waterjet` em `boat.ts`): sem hélice exposta; o empuxo sai do **bocal** (que o guidão
  gira e o trim VTS inclina) e só existe com a **grade de admissão** no fundo submersa — no ar o giro dispara e o
  empuxo some. Sem empuxo não há direção. **iBB**: N = caçamba no meio (empuxo líquido zero, o rotor continua girando),
  R = ré e **freio** (de ~100 km/h a < 5 km/h em ~4 s com o gatilho apertado).
- **Comandos** (painel Y, `systemsPanel.ts` com `startStop`): **START** (segurar) e **STOP** redondos, **clipe do
  cordão de segurança** (solto = não liga; puxado = desliga), **MODO ECO/SPORT** (ECO limita o gatilho a 55 %),
  manete `handlebar` (`levers.ts`: **gatilho** do acelerador + alavanca do **iBB** F·N·R), **VTS** (trim do bocal) e
  buzina. Sem chave geral, sem registro de combustível, sem luzes (uso diurno). Display de avisos estilo vidro.
- **Casco selado + sifão**: o convés autodrena (a água por cima não entra); o sifão do jato esvazia o porão com o
  motor rodando. **Virou?** O piloto nada até a moto e a **desvira** (`updateRighting`), depois todos sobem pela popa
  e ele prende o cordão de novo.
- **Visual** (`presentation/jetskiMesh.ts`): casco em V com quina e verdugo, convés com estribos e tapete, capô com
  adesivo **300**, banco com degrau do garupa, guidão que gira (gatilho e alavanca do iBB animados), botões START/STOP
  e o cordão laranja, painel digital que acende com a central acordada, retrovisores, plataforma de popa com alça,
  bocal com o rotor e a **caçamba de ré** que desce em N/R. Esguicho de refrigeração ("xixi") a boreste.
- **Som**: o 3 cilindros procedural + o **assobio do compressor** (sobe com o giro e a carga). Carretinha leve de um
  eixo puxada por um carro azul (`smallTow`); as vagas do pátio agora guardam 4 conjuntos (0, 2, 3 e 4; a 1 fica livre).
- **Calibração** (`node tests/debug-jetski.ts`): ~108 km/h a toda (limitador ~7900 rpm), 0→60 em 2,7 s, 0→100 em
  ~7 s, 72 L/h; curva a toda com o guidão todo ~30°/s sem virar; lotada ~100 km/h; ECO ~90 km/h; pega em ~1,5 s
  com a bateria a 60 % (a 35 % fica fraca, como nos outros).

## Cachoeira no fim do cânion e faixa "EM BREVE" no pórtico (v0.66.1)

- O cânion está **aberto** de novo: a barreira de boias da entrada (`CANYON_BOOM`, `buildComingSoon`) ficou guardada para outro uso — `buildWorld({ canyonClosed: true })` ainda a monta.
- **Cachoeira** (`FALLS` em `sim/world.ts`, `buildWaterfall` em `presentation/comingSoon.ts`): logo depois do pórtico, a água despenca ~13 m de um paredão de pedra (colisor na física). Visual: lâmina com estrias que escorrem, a água do rio em cima, névoa (partículas) e espuma na base; som de rugido pela distância (`audio.setWaterfall`).
- **Correnteza** (`FALLS_CURRENT`, soma com a do rio): 5,5 m/s na queda (3,4× o meio do rio), suavizada do lado do rio; um barco à deriva é levado ~33 m rio abaixo em 15 s. A lancha e o bote com o tanque cheio ainda chegam ao pórtico (os testes do combustível passaram a usar as duas correntezas, como no jogo).
- **Pórtico de largada** com a faixa **EM BREVE — O JOGO COMEÇA AQUI · NOVAS ÁREAS NAS PRÓXIMAS ATUALIZAÇÕES** (`comingSoonMaterial`) e o aviso "em breve vamos lançar as atualizações com as novas áreas!" ao chegar a 30 m.

## Lago ampliado e cânion "EM BREVE" (v0.66)

- **Lago ~5× maior** (`LAKE_LOBES` em `sim/world.ts`): dois lobos elípticos — leste (centro 650, −10; 480 × 390 m) e oeste (−670, 90; 450 × 350 m) — unidos ao lago original por uma união suave (`smin`) no campo de distância `lakeR`. Água: 0,265 → 1,350 km² (sem o rio). Píer, rampa, marina, ilha, estrada, pátio e a foz do cânion: mesma cota de antes (conferido ponto a ponto); só as antigas margens leste e oeste viraram passagem para os lobos.
- **Visual:** terreno de 3,6 km (antes 2,6) com as subdivisões crescendo junto (~10 m por célula, igual), água até 3,6 km e o dobro de árvores numa área maior.
- **Cânion fechado por enquanto** (`CANYON_BOOM`, `buildWorld({ canyonClosed: true })` só no jogo): barreira flutuante de boias laranja atravessando o rio logo depois da foz (colisor raso na linha d'água) e a faixa **EM BREVE** entre dois mastros (`presentation/comingSoon.ts`); ao chegar a 90 m aparece o aviso "em breve vamos lançar atualizações — o cânion e novas áreas estão chegando!". O relevo do cânion não mudou e os testes dele continuam com o rio aberto.
- Testes ("cenário"): área de água 5,10× a original; a barreira segura o barco 2,6 m antes dela. No navegador: faixa legível de quem vem do lago, aviso na aproximação, lobo leste com 7 m de fundo.

## AR-10: chave GOV e sobrevelocidade do N2 (v0.64)

**v0.65.3:** o TESTE (18 px) fica alinhado com a letra "E" de "N2 SOBREV." e na altura dos LEDs (`TurbinePanel.alignTest`, recalculado a cada 0,4 s); o painel continua com 744 px. Splash com "JOGAR MODO PLAYGROUND".

**v0.65.0:** botão **TESTE** (segurar: todas as luzes e LEDs acesos + alarme, só com energia no barramento); relógios com 88 px; luzes em duas linhas — BAT, STARTER, IGNIÇÃO, GERADOR, GOV / EXT PWR, ÓLEO QUENTE, EGT ALTA, CHAMA, N2 SOBREV. Menu inicial em ordem de potência: bote, AR-6, AR-9, AR-10.

**v0.64.4:** relógios do Y com 82 px; luz **GOV** única (âmbar = chave desligada, apagada = ligada, verde piscando = governador atuando); luz **CHAMA** = fogo saindo do escape (`TurbineExhaustFx.fireRate`, o mesmo cálculo das partículas; acende na labareda do acendimento).

**v0.64.3:** luz **GEN** = gerador fora do barramento ("cockpit escuro"): acesa antes da partida e se ele cair; apaga quando ele entra (conferido: acesa parada e na partida, apagada em marcha lenta, acesa ao desligar a chave GEN, apagada ao religar).

**v0.64.2:** luz **BAT** = bateria alimentando o barramento (descarregando): parada −9,7 A acesa, partida −164 A acesa, gerador no barramento +15,3 A apagada.

**v0.64.1:** a proteção automática de sobrevelocidade saiu (pedido do usuário): com o GOV desligado, acima de 106 % de N2 o desgaste sobe ∝ excesso (`(N2 − 106)/100` por segundo) até a turbina travar — no teste, N2 a 125 %, 9 % de desgaste em 3 s e quebrou em 7,6 s. Com o GOV ligado, a toda com ondas, nenhum desgaste. Luz **GOV** (verde) no lugar da CHAMA: acende enquanto o governador limita o combustível (`Turbine.govActing`). Os displays de avisos não criam rolagem no painel (`contain: paint`; painéis com `overflow-x: hidden`).


- **O que limitava a aceleração em N:** o governador da turbina livre. Em neutro a hélice quase não tem carga; pouco gás leva o N2 a 100 % e o governador corta o combustível a ~101–104 % — o N1 fica em ~71 % (EGT ~500 °C) mesmo com a manete toda.
- **Chave GOV** (`Turbine.governor`, chave 8 da botoeira): ligada (padrão; no FADEC sempre governa) = como acima. Desligada (manual) = a manete comanda o combustível direto: em N o N1 sobe (80 % no teste), mas a turbina livre sem carga dispara: aviso **N2 SOBREV.** acima de 106 % e a **proteção independente de sobrevelocidade** (não desliga) corta o combustível a 113 % e soma 5 % de desgaste. Anunciador **GOV OFF** (âmbar).
- **Governador revisto:** proporcional + antecipação pela aceleração do N2 (perto do limite) + **corte rápido de combustível** acima de ~104 % (a potência cai com o combustível antes de o N1 desacelerar). Motivo: com ondas, a hélice de superfície ventila e o N2 saltava até 113 % a toda — antes isso ficava escondido por um teto de 110 % no N2, que foi tirado (agora vai a 125 %).
- Testes: GOV ligado em N a pleno → N2 102,8 %, N1 71 %; GOV desligado em N → N1 80 %, corte a 113 % em 2,3 s, turbina apagada e desgaste; a toda com ondas e GOV ligado → N2 máx. 105,5 % sem cortar; óleo a toda 90 °C. No navegador: GOV OFF âmbar, N1 76 %, corte e "AVARIA MOTOR 5%".

## Abandonar o barco — barra de espaço (v0.63)

**v0.63.5:** nado de colete até ~0,55 m/s (antes 0,35): voltam a bordo em 4,9 s de perto; pulando a 65 km/h, em 173 s.

**v0.63.2:** longe do casco a pessoa não acompanha mais o barco (só quem segura o cabo de mão, a < 0,6 m do lugar); volta a bordo com o barco a até 3 km/h. Pulando a 65 km/h, 6 s depois ela nada a 0,35 m/s; o barco desliza ~80 m e para, e a volta leva 274 s.

**v0.63.1:** dois toques — o 1º espaço tira só os passageiros (o piloto fica no comando e o motor segue ligado); o 2º (ou sem passageiros) tira o piloto, e o corta-circuito desliga o motor. Nado de colete até ~0,35 m/s (antes 0,7): no teste, voltam a bordo em 6,7 s.

`Speedboat.abandonShip()`: os ocupantes pulam na água de colete, cada um pelo bordo do seu banco, com impulso para fora e para cima (`Swimmer.jumped`). O cordão do **corta-circuito** está no piloto: com ele fora o motor desliga (`stall = "lanyard"`). Na água eles nadam até o seu lugar em volta do casco (o mesmo nado do emborcamento) e **voltam a bordo** sozinhos (`updateSwimmers` → `occupants`, contador `reboarded`) quando chegam a ~0,45 m do lugar, depois de 2,5 s na água, com o barco **de pé, não afundado e a até 3 km/h** (v0.63.2). Na **AR-10 virada** o piloto fica preso no cinto do habitáculo fechado; o espaço o tira da cabine e ele fica na água, a salvo — com o barco virado ninguém volta a bordo (R recomeça). Testes ("abandonar"): 2 pessoas pulam, motor desligado pelo corta-circuito, afastamento de 3,3 m, todos a bordo de novo em 4,2 s; AR-10 virada: o piloto sai e fica na água. No navegador: o piloto da AR-6 pula, nada e volta ("Todos de volta a bordo").

## Painel da AR-10 (v0.62.3 → v0.62.7)

**v0.62.7:** START em cima (legenda AUTO-START) e STOP embaixo.

**v0.62.6:** alinhado — botoeira das 7 chaves numa faixa; START/STOP numa seção própria ao lado de baterias / tanque / bomba; manetes alinhadas pela base; o aviso de "sem pressão" do câmbio hidráulico vai para o display de avisos.

**v0.62.5:** 700 px de largura, em faixas: mostradores / anunciadores (4 colunas) / botoeira de partida (7 chaves + START/STOP, com mais folga entre o START, o texto FADEC e o STOP) / sistemas / manetes / avisos.


**v0.62.4:** 840 × 555 px em faixas independentes (flex): [mostradores | anunciadores em 2 colunas] / [botoeira de partida: 7 chaves + START/STOP] / [sistemas | manetes] / [avisos]. A **GPU da doca não fica no Y** (comando externo): cabo pelo J, na barra de atalhos à esquerda do HUD, e o estado no visor do carrinho.

v0.62.3, em grade (`.tp-grid`): no alto os 8 mostradores e, ao lado, os anunciadores em 2 colunas; no meio a botoeira de partida (as 7 chaves + START/STOP) e, embaixo dela, sistemas (baterias, tanque, bomba de porão) com a **GPU da doca** (botão do cabo + estado); à direita, numa coluna, as manetes (potência e marcha, buzina e trim); no pé, o display de avisos. 960 × 555 px (antes 690 × 694) — não cobre o HUD. Em tela estreita (< 900 px) a grade vira uma coluna só.

## Painéis estreitos (v0.62.1 → revisto na v0.62.2)

**v0.62.2:** a largura mínima ficou ruim; agora a AR-10 tem 690 px (mostradores e anunciadores numa linha, as 7 chaves + START/STOP numa botoeira só) e o painel de sistemas até 640 px (PARTIDA e COMANDO lado a lado quando cabem), com mais folga entre a barra do trim e o botão e em volta da buzina.

v0.62.1: os painéis do Y ocupavam a menor largura possível: AR-10 com 492 px (antes 830) — mostradores em 2 linhas de 4, anunciadores em 2 linhas, faixa de chaves em 2 linhas ao lado de START/STOP, sistemas e manetes empilhados; sistemas dos barcos a pistão com ~470 px (antes até 760) — PARTIDA, COMANDO e SISTEMAS empilhados, cada um na largura do painel. O botão redondo vermelho da AR-10 diz **STOP** (sem legenda embaixo); o verde, START, com "FADEC" embaixo.

## Painel da AR-10 sempre completo, checklist, buzina/apito (v0.62)

- **Painel de partida sempre completo** (`turbinePanel.ts`): as 7 chaves (MAIN … GERADOR) ficam sempre à vista, ao lado de dois **botões redondos** (no estilo do STOP do bote): **START** = partida automática (FADEC; = P) e **CORTE** (no FADEC corta/aborta; no manual fecha o combustível e solta starter e ignição). O seletor FADEC/MANUAL saiu: um **indicador** no título mostra quem comanda — **mexer em qualquer chave (menos a MAIN) passa para o MANUAL** (o FADEC deixa de proteger), e START (ou P) devolve ao FADEC. Voltar ao FADEC não liga mais a MAIN (`Turbine.setFadec`).
- **CHECKLIST**: o botão no título abre uma janela à parte (`ChecklistPanel`, arrastável) com a partida automática e a manual; cada item é marcado ✓ pela telemetria real e o próximo fica em destaque.
- **Buzina** no painel Y de todas as embarcações (segurar, `InputManager.panelHorn`, o mesmo do B) e **apito** de bolinha no bote (`audio.setHorn("apito")`: ~3,1 kHz com o trinado ~27 Hz + sopro; não depende de bateria). A ajuda mostra "B apito" no bote.
- **Trim só com a barra** (faixa de trim verde, tilt âmbar) + botão UP/DN; o bote segue com o pino.
- **Compacto**: chaves e mostradores menores, dicas das manetes viraram tooltip, sem títulos de seção no painel da turbina (563 px de altura, antes ~720).

## Avisos no display do painel e trim no Y (v0.61)

- **Avisos de sistemas/motor no display do painel**: `sysToast` (main.ts) manda os avisos de chaves, partida, marcha, combustível, porão, trim/tilt, GPU, jump start, eventos da turbina, avarias e falhas para o display do pé do painel do Y quando ele está aberto (`SystemsPanel.flash` / `TurbinePanel.flash`, ~6 s; depois volta o aviso de estado). Com o painel fechado continuam no aviso do HUD. Avisos que não são de sistemas (amarras, carro, vento, lotação, pausa, barco virado/afundado) seguem no HUD.
- **Trim no painel Y** (`LeverControls.setTrim` / `updateTrim`, junto das manetes), pelo tipo de embarcação:
  - **AR-6** (popa): **TRIM / TILT** — botão basculante UP/DN momentâneo (= E/Q) e barra (a vista de lado do motor saiu na v0.62) com a faixa de trim (verde, −6° a +10°) e a de tilt (âmbar, até +60°); mostra "TILT BLOQUEADO" e "SEM FORÇA (relé)".
  - **AR-9** (rabetas): **TRIM DAS RABETAS** — o mesmo botão, as duas rabetas juntas (o trim é comum aos dois pés).
  - **AR-10**: **TRIM DA TRANSMISSÃO** — imersão da hélice de superfície (−5° a +8°, tilt curto de 12°).
  - **Bote**: sem trim elétrico — o **PINO DO TRIM** no suporte do motor (furos 1–3 e T = tilt travado), com ▲▼ para mudar o pino (só com o acelerador solto, como antes no E/Q).
- O botão de trim é mais um dispositivo de entrada (`InputManager.touchTrim`), como as manetes.
- No navegador: AR-6 — aviso do registro no display (HUD sem aviso), UP segurado 1,5 s → +7,4°, 6 s → tilt 55° (pé fora d'água, marcador na faixa âmbar); bote — pino 2 → 3 e o aviso "Motor no pino 3 de 3" no display; AR-10 — DN → −2,0° e o aviso do modo manual no display de vidro.

## AR-10: EXT PWR sem MAIN e falha do EXT PWR (v0.60.3)

- No manual a chave **EXT PWR** é só do piloto: muda de posição sempre (`EngineSystems.extPwr` não é mais zerada quando o cabo sai, exceto no FADEC). O efeito depende do cabo, da GPU estável e da MAIN (`extOnline`).
- Anunciador **EXT PWR**: verde = GPU no barramento; **âmbar piscando** = GPU disponível/partindo mas fora do barramento (relé aberto **ou sem MAIN** — a luz é alimentada pela própria GPU); **vermelho piscando** = falha.
- **Falha do EXT PWR** (`telemetry.extPwrFault`): manual, chave em ON, **sem a GPU conectada** e o barco energizado (MAIN + fonte) → EXT PWR vermelho, alarme de cautela (o mesmo "master caution" do óleo) e aviso na tela. Some ao desligar a chave ou conectar a GPU.
- Testes: sem MAIN com a GPU estável a chave fica em ON e o barramento em 0 V; sem GPU e energizado → falha; chave desligada → a falha some. No navegador: âmbar piscando sem MAIN, vermelho piscando com o alarme sem GPU.

## AR-10: chave MAIN (v0.60.2)

A antiga chave BAT da AR-10 chama-se **MAIN**: ela liga o barramento dos **sistemas eletrônicos** (`Turbine.master` → `EngineSystems.busOn`), não a bateria — quem coloca as baterias no barramento é o seletor **OFF / BUS / BOTH**. A **espia** da MAIN acende quando ela está em ON **e** o barramento tem tensão de qualquer fonte: baterias (BOTH), GPU (BUS ou BOTH, EXT PWR fechado) ou o gerador da turbina. Em BUS sem GPU nem gerador ela fica em ON com a espia apagada. O anunciador **BAT** continua mostrando as baterias no barramento. No navegador: BOTH → espia acesa (24,4 V); BUS sem GPU → ON e apagada; BUS + GPU → acesa (27,9 V); MAIN desligada → 0 V.

## Acelerar em neutro no painel, câmbio hidráulico, lanterna e displays (v0.60)

- **Acelerar em neutro pelas manetes** (`LeverCmd.neutral` → `VehicleInput.neutralThrottle`, a mesma função do N + W): na manete de topo da AR-6/AR-9, o botão **N** no meio do quadrante só arma com a manete em N; armado, empurrar a manete só acelera (a marcha fica em N; sem limite em N desde a v0.60.4) e ele desarma quando a manete volta para N. Na AR-9 cada manete tem o seu botão. No bote, o punho girado com o câmbio em N acelera em neutro (era o defeito relatado: o punho em N não fazia nada); na AR-10, a potência em N também.
- **Câmbio hidráulico da AR-10** (`params.hydraulicShift`): as embreagens da caixa reversora dependem da pressão de óleo da bomba acionada pelo motor — com a turbina parada a alavanca mexe, mas a marcha **não engata**; se a turbina para engatada, volta para N. O painel avisa "SEM PRESSÃO". Os barcos a pistão (câmbio mecânico) seguem engatando parados.
- **Lanterna de mão** no bote (manual, a pilha) no lugar da chave de painel.
- **Display de avisos** (v0.60.1, `setRd` em `switches.ts`, classe `.msg-rd`): os avisos no pé dos painéis do Y ficam numa caixa de tamanho fixo (não deformam o painel); se o texto não couber, ele rola de um lado para o outro. Estilo por embarcação (`data-disp`): LCD verde com luz de fundo (AR-6), VFD âmbar (AR-9), LCD cinza refletivo (bote), vidro ciano de cockpit (AR-10). As leituras embaixo das chaves ficam no estilo simples.

## Seletor de baterias da AR-10, autoteste ao energizar e manetes (v0.59)

- **AR-10, seletor de baterias** (`batterySel` "off" | "bus" | "both", rotativo no painel de partida): as duas baterias de 12 V ficam **em série** (24 V) — por isso não há "1" e "2" como na AR-9 (uma sozinha daria 12 V). **OFF** isola o barramento; **BUS** tira as baterias e deixa o barramento só com a GPU (EXT PWR) ou o gerador (para partir só pela GPU, ou poupar baterias fracas); **BOTH** põe as duas em série no barramento. A chave **BAT** (`Turbine.master`) passa a ser o **mestre do barramento** (`EngineSystems.busOn`): desligada, nada chega a ele — nem a GPU, nem o gerador — e com a turbina rodando o solenoide de combustível fecha e ela apaga. FADEC: OFF ou BUS sem GPU → "sem energia".
- **Autoteste ao energizar** (pistão): com a chave de ignição já em ON e a chave geral em OFF nada apita; ao ligar a chave geral a central acorda e apita o autoteste (`EngineUnit.keyLive`).
- **Starter da AR-10 no manual**: é um starter-gerador (sem embreagem); quem tira o modo de partida é o controle de partida. No FADEC o "speed switch" corta (a 45 %, reserva a 60 %); no **manual ninguém corta** — é o piloto. Esquecido ligado acima de 60 % N1: aviso, aquece 4× mais rápido e o térmico desarma (trava ~60 s).
- **Manetes no painel Y** (`presentation/levers.ts`), uma por tipo de comando: **AR-6** manete única de topo (marcha + acelerador, R ← N → F com detentes); **AR-9** duas manetes independentes (punho vermelho BB, verde BE: empuxo diferencial na mão); **bote** punho giratório da cana (tartaruga ↔ lebre) + alavanca de câmbio F-N-R no motor; **AR-10** manete de potência em T num trilho (LENTA → MÁX) + alavanca de marcha separada. O painel é **mais um dispositivo de entrada**: manda {marcha, acelerador} por motor para o `InputManager` (`touchLever` com um motor, `panelLevers` → `engineCmd` com dois); teclado/gamepad retomam no próximo toque. Duplo clique volta a manete para N.

## Chaves de ignição, LEDs e chave geral (v0.58)

- **Chave de ignição por motor** (`Speedboat.setKey(i, "off" | "on" | "start")`, `EngineUnit.key`, telemetria `keys`): OFF desliga a ignição (o motor para); ON liga a ignição e faz o autoteste (apita ~1 s se houver tensão; sem tensão, nada); START gira o arranque **enquanto segurada** (`manualCrank`, sem o limite de 4 s do P) e volta para ON ao soltar (mola, `bindKeySpring`). Só em N. A AR-9 tem uma chave por motor (BB e BE). O P continua funcionando (liga as chaves em ON e faz a partida automática). No bote: **manete da corda** (= P) e **STOP**.
- **Chaves elétricas**: a posição é do piloto e não depende de energia; só o **LED** (a espia) acende quando a função está energizada (`setToggle(…, on, lit)`). Sem bateria, LUZES/BOMBA/BOMBA COMB./IGNIÇÃO ficam em ON com o LED apagado.
- **Registros de combustível** (tanque nos quatro barcos e a condição CORTE/LENTA da turbina) são seletores rotativos de punho amarelo, como a chave de baterias.
- **Correção (AR-9 em BE):** o P conferia `systems.canStart()` (o banco BB), que em BE fica isolado com 0 V no barramento → "bateria fraca". Agora cada motor confere o banco que o alimenta (`bankFor`).
- **Chave geral em OFF com o motor ligado:** os motores a pistão (AR-6, AR-9) **seguem ligados** pelo alternador, que segura a ignição; a bateria não carrega e o painel avisa do risco ao regulador. O bote (magneto) não depende de bateria. Na **AR-10** o gerador da turbina segura o barramento; sem gerador e sem GPU o **solenoide de corte de combustível** (normalmente fechado) perde a tensão em 0,3 s e a chama apaga.
- `telemetry.houseV`: tensão do barramento da casa (em BE é o banco de boreste); luzes, buzina e LEDs usam ela.

## Chaves de painel (v0.57)

Os painéis do Y usam chaves desenhadas em CSS (`presentation/switches.ts`, estilos em `index.html`), sobre uma placa com parafusos:

- **alavanca** (`toggle`): haste de inox com ponta esférica, porca sextavada, legendas gravadas em cima/embaixo e LED verde. Variantes: haste de ponta vermelha (combustível, condição da turbina) e **capa de proteção** vermelha que levanta (STARTER);
- **alavanca de 3 posições** (`tri`): bomba de porão ON / OFF / AUTO. O LED fica âmbar quando a bomba está armada e verde quando o motor dela está girando;
- **seletor rotativo** (`rotary`): chave geral de baterias com punho vermelho (OFF / ON; na AR-9 OFF / IND / BB / BE / AMBAS);
- **puxador** (`pull`): afogador do bote, que sai do painel e mostra a haste quando puxado.

**AR-10, baterias:** barcos a turbina desse porte usam um banco de 24 V (duas baterias de 12 V em série) com **chave geral** (BAT); alguns barcos de corrida têm uma segunda bateria só para os instrumentos e o FADEC. Aqui é um banco com a chave BAT. Ela fica no painel nos dois modos: no FADEC é do piloto (a automação não a liga), e sem BAT e sem GPU o P responde "sem energia no barramento". A âncora da AR-10 ganhou **molinete elétrico** (35 A reais a 24 V).

**Som da bomba de porão:** zumbido do motor DC sempre que a bomba gira (ON mesmo seca, ou AUTO com a boia), mais agudo seca e mais grave bombeando; o chiado da água do jato continua à parte.

## Painel de sistemas (v0.56, tecla Y)

Nos barcos a pistão o **Y** abre o painel de sistemas (`presentation/systemsPanel.ts`, arrastável; na AR-10 o Y continua abrindo o painel de partida da turbina, que ganhou a mesma linha de sistemas):

- **Chave de baterias** (`Speedboat.batterySel`): com um banco, OFF / LIGADA (desligada: sem partida, sem bomba de porão, sem luzes). Na **AR-9** (dois bancos): **IND.** (cada motor no seu banco, a casa no de bombordo — o normal), **BB** ou **BE** (um banco alimenta os dois motores e a casa; o outro fica isolado — a temperatura e o combustível de cada motor continuam separados, só a parte elétrica muda de rota), **AMBAS** (bancos em paralelo: a carga se iguala) e **OFF**. Com o banco BE zerado: IND. pega só bombordo; BB pega os dois; BE nenhum; AMBAS iguala a carga e pega os dois. O relógio de um banco isolado mostra a tensão da própria bateria.
- **Registro do tanque** (`EngineSystems.fuelValveOpen`, `lineL`): fechado, o motor ainda roda com o combustível que ficou na linha (0,08 L na AR-6, 0,04 L no bote, 0,2 L na AR-9, 0,3 L na AR-10), engasga no fim e morre; aberto de novo, a linha enche e ele pega.
- **Afogador** (bote carburado, `params.carbureted`, `Speedboat.choke`): com o motor frio a corda pega mal sem afogador (~7 % por puxada) e bem com ele (~85 %); com o motor quente e o afogador puxado a mistura fica rica — gira baixo e **afoga** em ~15 s. O bote sai do píer com o motor frio.
- **Bomba de porão** (`Speedboat.bilgeMode`): OFF (não bombeia nem com água), AUTO (a boia, como antes) e ON (manual, mesmo seca).
- **Luzes** de navegação (o mesmo do L).

## Tela de splash (v0.49–0.50)

A abertura (`#splash` em `index.html`, fluxo em `main.ts`: `showSplash` → `leaveSplash` → `showMenu`) é uma **imagem**: a ilustração vetorial `public/splash.svg` (pôr do sol num cânion: a AR-10 em primeiro plano com o rabo de galo da hélice de superfície e o escape de inox, a AR-9 rebocando um wakeboarder, parasail puxado pela AR-6, banana boat puxado pelo bote, boias de canal e a marca AQUA RUSH), cobrindo a tela. Na tela só há:

- o **idioma**: Português (Brasil) com a bandeira (selecionado, guardado em `localStorage` `aquarush.lang`) e English com a bandeira dos EUA e o selo **SOON** (não clica; ainda não há tradução);
- **JOGAR** → escolha do barco. Com `?barco=` na URL o jogo pula a splash e o menu.

## Lancha de turbina AR-10 (v0.48)

Quarta embarcação: **10 m, piloto único no centro, habitáculo fechado**, uma **turbina a gás de eixo livre** (~1100 shp) e uma transmissão de superfície com **hélice de superfície** (`TURBINA` em `params.ts`, modelo em `sim/turbine.ts`, visual em `presentation/turbineMesh.ts`).

- **Turbina** (`Turbine`, sem Babylon, testada no Node): gerador de gás (**N1** %) + turbina livre (**N2** %, eixo de saída 6000 rpm → hélice 2500 rpm pela redução 2,4). A manete comanda o N1 (marcha lenta 62 %, máximo 101 %) com aceleração limitada pela unidade de combustível (9 %/s). A turbina livre tem torque de "estol" ~2× o nominal com N2 baixo; a hélice absorve ∝ N2² × carga. O **governador** da turbina livre corta o combustível com N2 acima de ~101 % (sem carga, a toda: 103 %). EGT, torque, pressão de óleo e consumo (85 L/h em marcha lenta, ~430 L/h a toda) saem do mesmo modelo.
- **Partida (P, em N)**, como num turboeixo real: o **arranque** (starter-gerador, ~350 A) gira o gerador de gás; a **12 % N1** abrem a **ignição** (velas estalando) e o **combustível**; **acende** ~1 s depois (EGT sobe de uma vez, "vuum"); o gerador de gás acelera com o arranque ajudando e a EGT faz um pico (~660 °C com a bateria a 60 %); a **45 % N1** o arranque e a ignição desligam; **marcha lenta** a 62 % (~21 s no total). P de novo aborta a partida ou corta o combustível: a turbina desacelera (~18 s até 8 % N1) e só aceita nova partida abaixo de 8 % N1. **Falhas**: bateria a ~40 % → arranque lento, mais combustível que ar → **partida quente** (EGT passa de 780 °C, o combustível corta); bateria a ≤ 30 % → **partida pendurada** (o arranque não leva o N1 a 12 %); sem combustível → **não acende**. O jump start ajuda.
- **Hélice de superfície**: trabalha ventilada de propósito, com ~metade do disco fora d'água em planeio (imersão média 0,48 a toda). Menos imersão = menos carga e menos empuxo; mais imersão (parado, popa baixa) = mais carga e rendimento ruim em baixa velocidade. O **trim** da transmissão muda a imersão (trim −5° carrega mais a hélice). Força lateral da hélice ("prop walk") de 5 % do empuxo. Não conta como "ventilação" no alerta.
- **Habitáculo fechado**: virando, o piloto fica preso no cinto, dentro da célula de segurança (ninguém vai para a água) e a turbina apaga. Afundando, ele sai pela escotilha.
- **Hélice de superfície** (v0.55, `buildSurfaceProp` em `turbineMesh.ts`): 6 pás estilo **cleaver** (cutelo) de inox polido — bordo de ataque afiado e curvo, bordo de fuga **reto** (radial) e grosso (a seção é uma cunha), **cup** na borda de fuga, passo torcido pelo raio e caimento para trás — sobre um cubo longo e cônico com a porca; disco de borrão com a rotação.
- **GPU: desconexão em duas etapas** (v0.55, `gpuState` "stopping", `GPU_STOP_S` = 4 s): com o J o cabo sai na hora (a energia some); o diesel continua rodando sem carga por ~4 s ("STOPPING" na tela, lâmpada piscando, som a 1500 rpm) e só então desliga. Reconectando nesse intervalo, ela volta direto a ON.
- **Temperatura do óleo** (v0.54, `Turbine.oilC`, `oilWarnC` 110 °C, `oilRedC` 120 °C): o óleo esquenta com a rotação e a potência (mancais e engrenagens da caixa de redução) e é resfriado no trocador de calor pela água da bomba mecânica (vazão ∝ N1, só com a tomada submersa); a válvula termostática o segura em ~75 °C. Na água: ~79 °C em marcha lenta e ~91 °C a toda. **Fora d'água** (tomada fora da água, barco na carretinha) só o ar o resfria e ele sobe sem parar: a 110 °C o **alarme de óleo quente** (relógio ÓLEO °C vermelho, luz ÓLEO QUENTE no painel, etiqueta SUPERAQUECIMENTO e o alarme sonoro de dois tons) e acima de 120 °C os **mancais se desgastam** (`wear` → avaria do motor → a 95 % a turbina trava). **Não há corte automático** por temperatura (diferente do motor a pistão, que protege e desliga): quem resolve é o piloto (reduzir, cortar ou pôr a tomada na água).
- **Água de resfriamento** (v0.53, `params.cooling`, `telemetry.coolingLps`): a turbina marítima resfria o óleo de lubrificação (e o da caixa de redução) em **trocadores de calor com água do mar**. A bomba é **mecânica**, na caixa de acessórios do gerador de gás: a vazão acompanha o N1 (~0,5 L/s só com o starter girando, ~1,9 L/s em marcha lenta, ~2,9 L/s a toda) e só existe com a tomada d'água da transmissão submersa (fora d'água, na carretinha, não bombeia e o óleo esquenta). A água sai por uma saída de 1 1/4" no espelho, bombordo, acima da linha d'água, num **jato** desenhado como o da bomba de porão (`presentation/waterJet.ts`: linha de emissão no referencial do barco, gotas e espuma onde bate na água; `jetStreakLocal` ganhou a direção de saída). **Fumaça do escape** (v0.53): com o starter girando a seco não há combustão, então não sai fumaça; só uma névoa branca se houver combustível acumulado na câmara (partida molhada).
- **Periféricos, energia e EXT PWR** (v0.52): a bomba de combustível (~8 A), as velas (~3 A), o solenoide de combustível e o FADEC/instrumentos (`Turbine.peripheralA`) puxam corrente do barramento — com só a bateria nele, o amperímetro mostra ~−13 A. Sem tensão no barramento nada elétrico funciona: a chave da ignição fica em ON mas não há faísca (sem luz, sem o "tic-tic"), o starter não gira e os instrumentos ficam apagados ("sem energia", ponteiro no zero; `turbine.powered`). A GPU tem **dois comandos**: o **cabo** (J, físico) e o **relé EXT PWR** (`EngineSystems.extPwr`), que a põe no barramento — no FADEC (`autoExt`) ele fecha sozinho com a GPU estável e a turbina parada e abre na marcha lenta (o cabo continua, a GPU fica ON a 0 kW até o J); no manual é a chave EXT PWR do painel. O **amperímetro do HUD mede só a bateria** (shunt no cabo dela): com a GPU no barramento, a corrente do starter vem da GPU e aparece no relógio **GPU A** do painel (e em kW na tela do carrinho), e a bateria aparece carregando.
- **Barramento de 24 V com três fontes** (v0.51, `EngineSystems.batteryOn` / `genOn`): a **bateria** (relé da chave **BAT**), a **GPU** (**EXT PWR**, quando o diesel dela está estável) e o **gerador** da turbina (chave **GEN**; o starter-gerador só gera com o starter desligado). Starter, velas, bomba de combustível, luzes, trim e bomba de porão estão todos nesse barramento: com a BAT desligada eles só funcionam se a GPU ou o gerador estiverem alimentando, e a bateria sai do circuito (nem carrega nem descarrega). Com a BAT desligada e a turbina rodando, o gerador segura o barramento em ~27,8 V. No FADEC o GEN liga sozinho na marcha lenta; no manual, sem ligar o GEN a bateria não carrega.
- **Defeitos de sequência** (v0.51, como numa turbina real): **combustível cedo** (antes de ~12 % N1, pouco ar para ele) → partida quente; **combustível sem ignição** → partida molhada (acumula e acende com labareda); **starter solto antes de ~40 %** → rollback (desacelera e esquenta); **starter ligado mais de ~40 s seguidos** → superaquece, o térmico desarma e ele fica travado ~60 s; **starter acima de 50–60 % N1** → a embreagem não engata/desengata; **sem bomba de combustível** abaixo de ~45 % N1 → não chega combustível; **sobretemperatura** → desgaste (`wear`) que vira avaria do motor e, a 95 %, **trava a turbina** (o reparo da oficina, R, conserta).
- **Partida por chaves: FADEC ou MANUAL** (v0.50, `Turbine`): a física é dirigida pelas chaves do painel — **BATERIA** (sem ela o starter, as velas e a bomba não funcionam), **BOMBA** de combustível (pressão; acima de ~45 % N1 a bomba do motor basta), **STARTER**, **IGNIÇÃO** e **COMBUSTÍVEL** (válvula / manete de condição CORTE ↔ MARCHA LENTA). A câmara acende com combustível + ignição e N1 ≥ 9 %; combustível sem ignição (ou com N1 baixo) **acumula na câmara** e, quando acende, queima de uma vez (**partida molhada**: labareda e EGT ~970 °C); acesa, ela acelera com o starter e só se sustenta sozinha acima de ~40 % N1 — soltar o starter antes faz ela desacelerar e esquentar (**rollback**). O **FADEC** aciona essas chaves na ordem certa e protege (aborta partida pendurada, sem acendimento e quente). No **MANUAL** ninguém protege: passar de 780 °C **desgasta a turbina** (`wear`, perde potência). O **painel de partida** (tecla **Y**, `presentation/turbinePanel.ts`, no alto à direita e **arrastável** pela barra de título — a posição fica salva em `localStorage` `aquarush.tpanelPos`) mostra em **instrumentos analógicos** com as faixas verde/amarela/vermelha e a leitura digital dentro (v0.52, `RoundGauge.bands`) N1, EGT, N2, torque, óleo, barramento e a corrente da GPU, além do combustível na câmara, as luzes EXT PWR / STARTER / IGNIÇÃO / CHAMA / EGT ALTA, os botões do FADEC ou as cinco chaves com o procedimento. No manual o P não dá partida.
- **GPU da doca** (v0.49, no lugar do jump start; **gerador a diesel** desde a v0.50, `EngineSystems.gpuState`): ao conectar, o diesel parte (~0,9 s de starter), pega, passa do ponto e assenta em 1500 rpm (~4,5 s) — a lâmpada do carrinho, a luz GPU do HUD e a EXT PWR do painel **piscam** — e só então a energia é **chaveada** (luz fixa). Som próprio (`EngineAudio.updateGpu`: pulsos de combustão, batida de diesel, zunido do gerador e o starter, mais baixo longe da câmera). A GPU e um **assistente de colete amarelo** (que olha para a lancha e se vira para o painel do carrinho com a GPU ligando) só aparecem com a AR-10. **Diesel visível e audível** (v0.51, `GpuCart.updateDiesel`): chaminé com **fumaça escura** quando o diesel pega, clareando até parar com a rotação estável; quando a carga sobe de repente (ex.: o starter da turbina engata, ~5 kW), o governador abre o combustível — **baforada escura**, a rotação "afunda" um pouco e o som encorpa (`updateGpu` com a potência) até estabilizar. **Tela de status na traseira** do carrinho: STOP / STARTING / STABILIZING / ON, a potência fornecida (`-4.9 kW`), a rotação e 28 V. fonte de solo de **28 V DC** (`EngineSystems.gpu`; no modelo "equivalente 12 V" = 14 V com resistência de 2,5 mΩ e energia da rede). Segura o barramento na partida (arranque mais forte → turbina mais fria), alimenta as cargas e carrega a bateria. **Só conecta atracado na vaga do píer** (J); desconecta sozinha quando a turbina chega à marcha lenta (`gpuAutoOff`, como se faz com o cabo) ou ao soltar as amarras. O carrinho amarelo (`presentation/gpuCart.ts`) fica no píer à ré da vaga, com carretel, painel, placa "GPU 28 V DC · 600 A" e lâmpada verde ligada; conectada, um cabo desce do carrinho, corre pelo convés e cai em barriga até a **tomada externa** no costado da lancha (há uma em cada bordo).
- **Sistema elétrico de 24 V** (v0.48.2, como nas turbinas: duas baterias de 12 V em série + starter-gerador de 28 V): o modelo elétrico continua em "equivalente 12 V" (`EngineSystemsParams.nominalV`) e a telemetria mostra a tensão real (×2) e a corrente real (÷2). Arranque: ~19,4 V sob ~175 A; marcha lenta com o gerador: 27,8 V. O voltímetro vai de 16 a 32 V (vermelho abaixo de 23 V). Buzina, luzes e o voltímetro do painel 3D usam a tensão relativa.
- **Painel**: **N1 %** e **EGT °C** grandes; **TORQUE %**, **N2 %** (com a rotação da hélice), **ÓLEO psi** (com a temperatura do óleo), combustível, bateria e amperímetro pequenos; luzes **ARRANQUE / IGNIÇÃO / CHAMA / EGT** da sequência de partida. Todos leem `BoatTelemetry.turbine`.
- **Som** (síntese própria, `EngineAudio.updateTurbine`): zumbido do eixo e **apito do compressor** que sobem com o N1, passagem das pás (agudo), tom da turbina livre (N2), **rugido da combustão** e **jato do escape** com a potência, ar nas tomadas, **zunido do starter-gerador**, **estalos das velas** ("tic… tic…", alternando os lados) e o **"vuum" do acendimento**. Dentro do habitáculo tudo chega mais baixo e sem os agudos. Desligando, o apito desce com o N1 (spool-down).
- **Escape, fumaça e fogo** (v0.48.1, `presentation/exhaustFx.ts`, só lê a telemetria da turbina): **um duto de inox polido** (prata) sai da traseira da tampa pelo centro, corre para trás e faz uma curva suave: a boca aponta **45° para cima** e para trás (v0.48.2; antes, chaminé e depois dois dutos achatados). Na partida: sopro de ar no arranque; **névoa branca** de combustível na ignição antes de acender; no **acendimento**, uma **labareda** curta pelos bocais e um bolo de **fumaça escura** que vai clareando enquanto o gerador de gás acelera; na **partida quente** (EGT perto de 780 °C), **labaredas contínuas** e **fumaça preta** até o combustível cortar. Em operação, fumaça fina, mais densa ao acelerar; no corte, fiapos brancos que somem com o N1. A fumaça sai com o gás, herda a velocidade do barco e sobe (gás quente).
- **Visual**: casco em V profundo (fundo preto, costado grafite, faixa amarela), **canopy** (bolha de vidro com arcos e escotilha de emergência), tampa da turbina com duas tomadas de ar e os dois dutos de escape, abas de trim, transmissão de superfície com quilha-leme, cilindros hidráulicos e a hélice de superfície. Carretinha de 10 m na caminhonete.

## Lancha rápida AR-9: dois motores (v0.47)

Terceira embarcação: **8,6 m, 2 lugares, dois V8 de centro de 300 hp com rabeta** (`RAPIDA` em `params.ts`). Usa a **mesma física** dos outros barcos; o que muda são os parâmetros e a lista `engines` (posição lateral de cada rabeta).

- **N motores na física** (`EngineUnit` em `boat.ts`): cada motor tem marcha, acelerador, rpm, arranque, cavitação, ventilação, imersão e consumo próprios. O empuxo de cada um é aplicado **na posição da sua hélice** (±0,55 m do centro), então o **empuxo diferencial** surge sozinho: um em ré e o outro à frente giram o barco quase no lugar. Para isso, o amortecimento de guinada em baixa velocidade cai a 5 % (`yawDampingLowSpeed`); andando ele volta ao normal.
- **Comando**: a manete e o volante comandam os dois juntos (as rabetas giram juntas, como com a barra de ligação). `VehicleInput.engineCmd` (opcional) dá marcha e acelerador por motor: **Z** segurado = BB em ré e BE à frente (gira para bombordo); **X** = o contrário. Soltar volta os dois à manete.
- **Partida**: a chave liga os dois **um de cada vez** (o 2º espera o 1º terminar o arranque). O arranque de cada V8 puxa ~200 A.
- **Dois bancos, um por motor** (v0.47.1, `Speedboat.systems2`/`banks`): cada V8 tem bateria de 100 Ah, alternador, arrefecimento e horímetro próprios; o tanque é comum. O banco de bombordo também alimenta a casa (luzes, trim, molinete, bomba de porão) e recebe o jump start. Banco de boreste zerado: só o motor de bombordo pega. O HUD mostra **TEMP BB/BE** e **BAT. BB/BE** (cada relógio lê o seu motor/banco) e o amperímetro do banco de bombordo.
- **Efeitos de água por hélice** (v0.47.1): rooster tail, bolhas de escape, névoa de cavitação e leque das pás saem de **cada** hélice, com a rotação, o acelerador e a imersão daquele motor. Sem esguicho de refrigeração (motor de centro: a água sai com o escape).
- **Telemetria**: `rpms`, `gears`, `throttles`, `thrusts`, `engines`, `propRpms` por motor. O HUD mostra **um conta-giros por motor** (RPM BB / RPM BE, até 6.000, vermelho em 5.000) e o velocímetro até 140 km/h.
- **Som**: o worklet ganhou o **V8 de virabrequim cruzado** (8 explosões a cada 720°, pulsação desigual por bancada, escape mais longo). O 2º motor é uma segunda voz (outra semente aleatória, levemente à direita no estéreo), com o rpm e a carga dele.
- **Visual** (`presentation/rapidaMesh.ts`): casco em V profundo com pintura de corrida, praça de máquinas com tomadas de ar, para-brisa baixo, dois bancos concha, painel da AR-6 deslocado para a frente do piloto, **duas rabetas** com hélices contrarrotativas. Carretinha de 8,6 m puxada pela caminhonete; no pátio os dois conjuntos que não estão em uso ficam nas vagas 0 e 3.

## Terreno do rio/cânion (v0.45.1)

A malha geral do terreno (2,6 km, `terrainSubdiv` 160/256/360 → 16/10/7 m entre pontos) não acompanha as paredes do cânion. `environment.ts` desenha uma **faixa detalhada** ao longo do rio (`RIVER_STRIP`: ±66 m do eixo, 2 m entre pontos, alturas de `groundHeight`) e rebaixa a malha grossa embaixo dela (8 m até 40 m do eixo, 0,6 m até 66 m, para não cintilar). Medido: erro máximo 0,3 m, 0 % do rio desenhado como terra (antes 6,6 % em `med`, 14,8 % em `low`).

## Embaixo d'água (v0.44)

`main.ts` testa se a câmera está abaixo da superfície (mesma `getHeight` da física, com a esteira). Embaixo d'água: `scene.fog` verde-azulada (densidade 0,07 + 0,01/m de profundidade), sem céu, sobreposição `#underwater` (tom e vinheta), `waterVis.under` (o shader desenha a superfície vista por baixo: janela de Snell com cosseno > ~0,66, reflexão interna total fora dela) e `audio.setUnderwater` (passa-baixa no master). A câmera externa desce até −0,75 de inclinação de órbita e não entra no fundo (`cam.ground`).

## Água e interação (v0.2)

- **Presets de água:** vidro (glass: sem ondas nem ondulação fina), calma, lago e forte. A física usa a mesma amplitude que o visual.
- **Reflexo planar real** (`med`/`high`): a lancha, as margens, as rochas e o píer aparecem refletidos, com a distorção vinda das ondas e da esteira. Em `low` o reflexo é do céu analítico.
- **Esteira dentro da água** (`wakeMap.ts`): uma textura de 192 m × 192 m ao redor da lancha, redesenhada a cada quadro a partir do histórico da simulação:
  - braços do V de Kelvin (19,5° em deslocamento, mais fechado em planeio), com crista, cavado e crista secundária que deslocam a superfície e entortam os reflexos;
  - ondas transversais em baixa velocidade (λ = 2πv²/g);
  - água revolvida da hélice (espuma que se abre e some) e "bigode" de espuma no costado e na proa;
  - **fervura de cavitação e ventilação** na popa.
- **Hélice:** a velocidade visual é **proporcional ao RPM do motor** (escala fixa de 0,12: 750 rpm = 0,75 volta/s e 5300 rpm = 5,2 voltas/s, medido no navegador). A rotação real (até ~48 voltas/s) causaria efeito estroboscópico a 60 FPS. Disco de borrão suave acima de 1200 rpm da hélice; bolhas, névoa e spray extra quando cavita ou ventila; aviso piscante no HUD e chiado no áudio.
- A água não aparece dentro do cockpit (tampa só de profundidade).
- **Hélice e splash (v0.8):** a fervura, a névoa, o rooster tail e as bolhas só aparecem com a hélice dentro d'água. **Aflorando**, as pás picam a superfície e jogam um leque de água para cima e para trás, mais forte com metade do disco submerso e com a rotação. **Recolhida**, só escorrem gotas do pé, que somem em alguns segundos.
- **Bolhas de escape na lenta:** com o motor ligado e a lancha devagar, os gases saem pelo cubo da hélice: bolhas sobem em rajadas e a superfície atrás do pé "ferve" fino.
- **Esguicho de refrigeração (tell-tale):** bico no capô inferior (boreste) com jato de gotas: em lenta é um fio fraco que cai rente ao capô (0,35 m/s); a velocidade (até 1,6 m/s), a vazão e a espessura sobem com o RPM (bomba d'água). O jato herda a velocidade da lancha.

## Esteira na física (v0.5)

- `sim/wake.ts` guarda o histórico da esteira: uma amostra a cada 0,1 s, por até **90 s**.
- Cada braço do V tem crista, cavado e crista secundária. O braço se abre com a idade (ângulo de Kelvin), alarga por dispersão e perde amplitude devagar: e^(−t/45) / √(1 + t/6).
- A física usa `WaterWithWake`: altura da onda base + marolas com idade ≥ 3 s (a onda do próprio casco já está no modelo do hump).
- **Teste:** um retorno de 180° cruzando a própria esteira. Sem esteira, a aceleração vertical máxima é 0,11 m/s²; com esteira, **11,2 m/s²** (um tranco de ~1 g). Custo: **0,047 ms/passo**.
- **No navegador:** cruzando a 41 km/h, a marola sob o casco tinha 0,20 m, com velocidade vertical de 0,87 m/s.

## Áudio (v0.4 → v0.6): motor de popa 4 tempos, 4 cilindros em linha (150 hp, como os 150 hp 4T reais)

**v0.5: síntese física em AudioWorklet** (`presentation/engineWorklet.js`):

- **Explosões:** cada explosão de cada cilindro (ordem de queima a cada 180° do ciclo de 720°) gera um pulso de pressão, com pequenos erros de ponto, diferença entre cilindros e variação aleatória de ciclo a ciclo. É isso que tira o som "eletrônico".
- **Escape:** os pulsos passam por dois tubos ressonantes (guia de onda com reflexões).
- **Saída:** pelo cubo da hélice (bem abafada, com borbulhar debaixo d'água; mais seca com a hélice fora) e pelo escape de marcha lenta acima d'água ("putt-putt" que some com carga).
- **v0.6, lenta de 4 tempos:** em baixa rotação os pulsos ficam longos e redondos ("tum-tum"), com menos irregularidade entre ciclos; o escape de lenta é grave (~250 Hz) e as válvulas ficam mais audíveis. Brilho (centroide espectral) da lenta: 480 Hz na v0.5 → **298 Hz**; volume da lenta abaixo do cruzeiro.
- **Mecânica:** tique de válvulas e ar da admissão. Motor de arranque na partida; sem combustão, só as compressões.
- **Validação offline:** `node tests/engine-audio.check.mjs` renderiza lenta, cruzeiro, rotação máxima e partida. O pico espectral cai na frequência de queima: 26/116/186 Hz contra 25/117/187 Hz esperados, sem NaN. Os WAVs ficam em `tests/out/` para ouvir.
- **Limitação:** continua sendo síntese. O realismo máximo exigiria gravações reais (licenciadas) em vários RPMs, misturadas.

Camadas que continuam no grafo do Web Audio (e reserva, caso o AudioWorklet falhe):

Tudo sintetizado (Web Audio), a partir do RPM e da carga da simulação:

| Camada | Modelo |
|---|---|
| Bloco do motor | onda periódica no ciclo de 4 tempos (fundamental = RPM/120). Ordens de queima (RPM/30 Hz) dominam; 2ª ordem e meias-ordens fracas dão o "ronronar" liso de um 4T de 4 cilindros. Saturação suave e filtro que abre com a carga; ressonância do capô |
| Escape pelo cubo | ruído grave modulado pelos pulsos de queima (borbulhar abafado). Fica mais seco quando a hélice sai da água |
| Válvulas | "tique" agudo discreto, mais audível em lenta |
| Rabeta | zumbido fino (~13 × rotação), só engrenado e com carga |
| Admissão | chiado de ar com acelerador alto |
| Câmbio | "clunk" ao engrenar F/R e ao soltar em N |
| Água, esguicho, cavitação | ruído filtrado ∝ velocidade; fio d'água constante; chiado áspero ∝ cavitação/ventilação |

Limitação: é uma síntese aproximada, não uma gravação. Validar o timbre de ouvido e ajustar os ganhos em `presentation/audio.ts`.

## Roteiro de testes (GDD A.12): resultados de 2026-10-31

`npm run test:sim` (dt = 1/120 s, águas calmas, salvo indicação):

| Teste | Resultado medido |
|---|---|
| 1. Estabilidade (60 s parada) | oscilação vertical 0,0000 m; pitch 0,39°; roll 0°; deriva 0. Com ondas: pitch ≤ 7°, roll ≤ 3° |
| 2. Aceleração | 0→30 km/h em 2,4 s; 0→60 km/h em 5,8 s; velocidade final 77 km/h a 5600 rpm; proa empina ~7,5° a ~17 km/h (hump); planeio a partir de ~25 km/h. Cavitação 0,83 na arrancada e 0 em cruzeiro |
| 3. Trim (acelerador 85 %) | pitch −1: −0,1° / 0: 0,6° / +1: 2,2°; velocidade 83,5 / 72,5 / 63,1 km/h |
| 4. Curva | baixa (22 km/h): raio 5 m. Alta (77 km/h, volante todo): raio 17 m, inclina 2,5° para dentro, perde velocidade |
| 5. Desaceleração e ré | solta o acelerador: do topo a 10 km/h em 12 s; com ré a toda (reverso), em 4,4 s; ré a toda: 23 km/h |
| 4b. Soltar o volante | depois de 3 s de curva a 55 km/h: guinada inversa 0°/s e rumo volta 0° (antes: −10°/s e 16°) |
| Tilt | trim máx navegando: tilt bloqueado e hélice na água; parado: recolhe a 60°, entrada d'água fora, empuxo 0 acelerando; trim− baixa de volta a 0° |
| Tilt engatado | a 12 km/h engatado (1480 rpm): o tilt sobe (12,7° em 2 s). Navegando a 49 km/h: bloqueado |
| Hélice no ar/aflorando | recolhido acelerando: imersão 0, empuxo 0, rpm 5941 com limitador ativo. Meio disco submerso (imersão 0,51): empuxo = 32 % do submerso |
| Motor no chão e acoplamento (v0.27) | baixando o motor na carretinha, o pé nunca entra no chão (folga ≥ 0,04 m) e o motor para apoiado (lancha em 8°, bote em 45° de tilt); bater 5 %, segurar o botão contra o chão por 8 s: 51 %; I desacopla, o carro sai e a carretinha fica parada (0,000 m); longe não acopla; de ré a bola chega a 0,32 m do acoplador e o I acopla; acoplada, a carretinha vem junto |
| Partida e combustível (v0.26) | partida em 2,30 m de água; saindo a toda: folga pé↔fundo 0,54 m (lancha) e 1,13 m (bote), sem avaria. Com 0,25 L / 0,05 L: no ritmo mais econômico o ponto mais longe fica 106 m / 348 m antes do fim do cânion; a toda entram no cânion até z = 254 / 247. Sem combustível: o arranque gira e o motor não pega |
| Combustível × cânion (v0.25) | com o combustível inicial (0,2 L lancha / 0,04 L bote), no acelerador mais econômico e seguindo o rio contra a correnteza, o motor morre ~575 m antes do fim do cânion; com o tanque cheio chegam em 105 s / 199 s; 10 pares de boias laterais, todas em 3 m de água |
| Carro (v0.24) | carro e caminhonete: 50,0 km/h para a frente, 0→45 km/h em 9,0 s / 8,1 s, rodas girando; curva a toda: aceleração lateral 7,85 m/s² (limite μ·g) e sai de frente; devagar não escorrega; roll de 5,7° numa encosta de 10 % (cada roda no relevo) |
| Poita com física e vaga (v0.23) | sem pedras (0 colisores); lancha e bote passando pela poita a 8 km/h e amarrando nela: a boia nunca entra no casco (≤ −0,33 m), fica a ≤ 1,8 m da poita do fundo; quem passa segue em frente (138 m / 80 m); amarra em 13,0 s / 13,6 s; conjunto parado e alinhado dentro da vaga 1 ⇒ estacionado; fora da faixa ⇒ não |
| Atracação e poitas (v0.22) | vaga do píer: lancha amarrada em 13,1 s (folga 0,20 m do píer, 2,6 m do centro da vaga), bote em 16,3 s (folga 0,04 m); sem avaria; poita P2: lancha amarrada em 11,7 s (proa a 0,28 m), bote em 11,9 s (1,86 m); M solta e o barco se afasta (26 m / 17 m em 10 s de ré). Estrada nova: rampa máx. 9,0 %, entrada do pátio 6,4 %; até a bomba: lancha 55,8 s, bote 67,8 s, sem bater |
| Estrada e posto (v0.21) | rampa máx. da estrada 8,9 %; emenda rampa→estrada 12 % (a própria rampa) e entrada do pátio 7 % (sem degraus); com perseguição pura pela estrada, caminhonete+lancha chega parada certa na bomba em 55 s e carro+bote em 68 s, sem bater; carro contra a loja para encostado (2,15 m do centro à fachada); longe da bomba não abastece. No navegador: +9 L em 6 s com a lancha |
| Motor na carretinha (v0.20) | com o barco preso o motor continua ligado (lenta 750 rpm), sem água de refrigeração fora d'água (esquenta 43 °C em 30 s), P desliga e dá partida (autoteste + arranque), quente demais recusa a partida, E/Q mexem no trim/tilt (+25° em 3 s) |
| Recarregar (v0.19) | ciclo completo para lancha e bote: carregar, rebocar 6 s, voltar de ré (o veículo para com as rodas na água), soltar, sair de ré e carregar de novo na carretinha deslocada: encaixa e prende a cinta (lancha 19,7 s, bote 13,7 s), a proa não atravessa o batente, sem avaria (`node tests/debug-reload.ts [lancha|bote]`) |
| Avarias e desengate (v0.18) | lancha contra pedra a 15 km/h: casco 17 %, motor 0 %; a 40 km/h: casco 100 %; raso de 0,75 m a 30 km/h com o motor baixado: motor quebrado, não liga; navegando normal a toda: 0 %; R repara. Subir na carretinha com o motor levantado (trim + 8° de tilt): 0 %; soltar a cinta e dar ré devagar com o motor levantado: sai do berço e flutua a 15 m do guincho, sem avaria. Rebocar com o motor baixado: o pé arrasta (100 %); levantado: 0 % |
| Veículo de reboque (v0.17) | carro e caminhonete: começam com a carretinha exatamente onde estava estacionada; parados na rampa não descem; 8 s acelerando tiram a carretinha da água (traseira 1,9 m acima d'água) a 14–17 km/h, em linha reta alinhada (0°); S freia e engata a ré (−2,5 m/s); de ré virando a carretinha dobra até o batente (80°); andando para a frente realinha (≤4,3°) |
| Neutro no painel, câmbio hidráulico, displays (v0.60) | AR-10: turbina parada com a manete em F → N; em marcha lenta engata F; cortada → volta a N. Bote: punho em N acelera em neutro (+2000 rpm) sem engatar. Um critério antigo ("resfriamento a toda") falhou só porque o bloco novo avançava o relógio das ondas compartilhado — o bloco ganhou água própria, o critério ficou igual. No navegador: bote com o punho em N → 3000 rpm (limite), lanterna acesa, LCD cinza; AR-6 com o botão N armado → N · ACEL 100 %, 3000 rpm, marcha N; AR-10 manete em F com a turbina parada → N e "SEM PRESSÃO", texto longo rolando no display de vidro; AR-9 VFD âmbar |
| Seletor da AR-10, autoteste, starter, manetes (v0.59) | AR-10: BUS em lenta com GEN segue acesa, sem GEN apaga em 0,38 s; BAT (mestre) desligada em lenta apaga; FADEC em OFF e em BUS sem GPU recusam; em BUS com a GPU parte (lenta em 19 s) com a bateria fora (0 A); BUS + GPU com BAT desligada: 0 V. Manual: acima de 60 % N1 o starter continua ligado; esquecido, avisa e desarma em 23 s. Pistão: chave em ON sem bateria fica em silêncio e apita ao ligar a chave geral. No navegador: manete da AR-6 (F 100 %), manetes BB/BE independentes (N / R), punho do bote (F 64 %) e câmbio, potência da AR-10 (F 51 %) e marcha; seletor OFF/BUS/BOTH (BUS sem GPU: 0,9 V e partida recusada; BOTH: 24 V) |
| Sem limite de giro em N (v0.60.4) | AR-6, N + botão a pleno: 5800 rpm (rotação máxima, abaixo do corte de 6100), empuxo 0 N, 0,00 km/h; F só engata com o giro baixo (0,64 s). Bote, punho a 60 % em N: +2988 rpm |
| Chaves de ignição e chave geral (v0.58) | AR-9 com o banco BB zerado em BE: os dois pegam (antes: "bateria fraca"). Chave: ON apita e não gira; START segurada pega em 1,2 s; soltou → ON e ligado; OFF para; engatado recusa; bateria zerada 8 s não pega. AR-9: só a chave BB → só BB; depois BE → os dois. Chave geral OFF com os motores ligados: seguem (alternador). AR-10: BAT off em lenta com GEN: segue acesa; sem GEN: apaga em 0,38 s. No navegador: AR-9 em BE parte pelas chaves (START segurado) e pelo P; com a chave geral em OFF e os motores parados, BOMBA/LUZES em ON com LED apagado ("sem energia"); bote: corda e STOP; AR-10 manual: chaves em ON com LED apagado sem BAT, acendem com BAT |
| Chaves de painel (v0.57) | molinete da AR-10 pagando cabo: −16 A na bateria de 24 V (critério −45…−15 A; no navegador −9,7 → −25,4 A). FADEC com BAT desligada e sem GPU: partida recusada ("noPower"; no navegador o aviso aparece e a fase fica "off"). No navegador: chaves da AR-6 (rotativa ON/OFF), do bote (afogador puxado), da AR-9 (rotativa de 5 posições em BB, registro fechado, bomba em ON girando seca) e da AR-10 (FADEC: BAT/TANQUE/BOMBA; MANUAL: 7 alavancas numeradas, capa no STARTER) |
| Painel de sistemas (v0.56) | registro fechado: a AR-6 em marcha lenta morre em 96 s (combustível da linha), motivo "combustível"; aberto de novo, pega em 2,3 s. Bomba de porão: OFF não tira (80 L), AUTO esvazia, ON liga seca. Afogador (bote frio, 40 tentativas): sem 7 %, com 85 % por puxada; quente com o afogador: afoga em 15 s. AR-9 com o banco BE zerado: IND. 1 motor, BB 2, BE 0, AMBAS iguala a carga e 2, OFF 0. No navegador: painéis da AR-9 (chave com 5 posições), do bote (afogador com a dica de motor frio) e da AR-10 (relógios maiores + sistemas) |
| HUD em duas faixas (v0.55.1) | no navegador: barras + relógios grandes em cima e os pequenos alinhados numa linha embaixo, centralizados, nos 4 barcos (bote 2, AR-6 4, AR-9 6, AR-10 7); a popa e a hélice da AR-10 aparecem acima do HUD |
| Hélice, GPU e layout (v0.55) | GPU: tirando o cabo, fica em "stopping" sem energia e desliga 4,0 s depois. No navegador: tela da GPU ON −0,7 kW → STOPPING 0,0 kW (1500 rpm) → STOP; painel no alto à direita sem tocar o HUD e arrastado para outra posição (salva); câmera com o barco acima dos relógios (popa e hélice visíveis); a hélice nova vista de perto embaixo d'água (render em resolução baixa nessa distância) |
| Temperatura do óleo (v0.54) | na água: 79 °C em marcha lenta (5 min), 91 °C a toda (2 min), sem alarme; fora d'água em marcha lenta: alarme aos 50 s, mancais se desgastando aos 67 s com a turbina ainda rodando (sem corte), 75 % de desgaste em 2,5 min (trava em ~2,7 min se nada for feito). No navegador: relógio ÓLEO °C vermelho com "DANO", etiqueta SUPERAQUECIMENTO e o aviso; a barra de atalhos termina antes dos relógios (635 px × 655 px) e cresce para cima; ajuda compacta à esquerda |
| Água de resfriamento (v0.53) | turbina parada: 0 L/s; só o starter (N1 ~17 %): 0,50 L/s; marcha lenta: 1,86 L/s; a toda: 2,90 L/s. No navegador: starter a 10 % N1 sem fumaça no escape; em marcha lenta (1,85 L/s) o jato sai pelo espelho (bombordo), cai em arco e faz espuma na água |
| Periféricos, energia e EXT PWR (v0.52) | bomba + velas + FADEC só na bateria: −12,7 A (24 V); sem barramento: chave da ignição em ON mas sem faísca e instrumentos sem energia; manual com a GPU estável e o EXT PWR aberto: barramento 0 V; fechando o EXT PWR: o starter gira (N1 18,3 %); FADEC abre o EXT PWR na marcha lenta com o cabo ainda conectado (GPU ON, 0 kW); partida quente agora na faixa de 42–45 % de bateria (a 43 %: aborta a 780 °C; a 60 %: pega com pico de 681 °C). No navegador: chave IGNIÇÃO em ON sem barramento = luz apagada e relógios "sem energia"; BAT + BOMBA ligadas: barramento 24,3 V e amperímetro −12,7 A; painel com os 7 relógios analógicos com faixas |
| Barramento, GEN e defeitos (v0.51) | BAT desligada + GPU: o starter gira (N1 18 %) com o barramento a 26,6 V; marcha lenta no manual com GEN desligado: bateria −0,1 A (não carrega); GEN ligado: +15 A; BAT desligada com a turbina rodando: barramento 27,8 V pelo gerador, bateria 0 A e carga inalterada, turbina segue rodando; combustível cedo (N1 6 %): EGT 883 °C; partida molhada: 1.205 °C; starter > 40 s: superaquece e trava (não religa quente); desgaste ≥ 95 %: turbina trava e o reparo zera. No navegador: painel no canto inferior direito com BAT/EXT PWR/GEN; GPU: fumaça na partida, tela STABILIZING (1403 rpm) → ON −0,4 kW → ON −4,9 kW com o starter engatado e baforada escura |
| Partida manual, GPU a diesel (v0.50) | GPU: o diesel estabiliza e chaveia a energia em 4,5 s; enquanto parte, o barramento continua na bateria (23,9 V). Manual: o P não dá partida; com a BATERIA desligada o starter não gira (N1 0 %); sequência certa chega à marcha lenta em 20,5 s com pico de EGT 655 °C; partida molhada (8 s de combustível sem ignição = 0,10 L na câmara) acende com labareda e EGT 966 °C, sobretemperatura e desgaste; starter solto a 25 % = rollback (não passa de 40 %, EGT 857 °C). No navegador: splash como imagem sem erros; GPU só com a AR-10; ao conectar, luz piscando e 24,7 V → estável em 28,0 V com EXT PWR verde; partida manual clicando no painel (starter, a 12,1 % ignição e combustível, a 45,1 % starter e ignição desligados) até a marcha lenta (N1 61,8 %, EGT 484 °C), com a GPU desconectada sozinha |
| GPU da doca e splash (v0.49) | AR-10 com a bateria a 15 % (sozinha: partida pendurada) e a GPU: pega e chega à marcha lenta em 19,1 s, pico de EGT 629 °C (mais fria), barramento mínimo 25,3 V, a GPU é desconectada sozinha na marcha lenta e a bateria carrega +3,4 pontos de % durante a partida. No navegador: GPU conectada atracado (28,0 V, +13 A, lâmpada verde, cabo do carrinho à tomada), desconecta na marcha lenta, reconecta atracado e cai ao soltar as amarras; splash sem erros no console, o card da AR-10 abre a escolha já com ela selecionada, English com SOON não muda nada |
| Lancha de turbina AR-10 (v0.48–0.48.2) | partida a frio com a bateria a 60 %: arranque → ignição e combustível a 12,0 % N1 → acende 1,1 s depois → arranque desliga a 45 % → marcha lenta em 20,6 s; pico de EGT 659 °C; sistema de 24 V: tensão mínima 19,4 V no arranque, 27,8 V em marcha lenta com o gerador carregando (+15 A); marcha lenta: N1 62 %, EGT 484 °C, óleo 70 psi, o starter-gerador carrega +30 A. Cortada: nova partida recusada com o N1 alto; N1 abaixo de 8 % em 18 s. Bateria a 40 %: partida quente (EGT 780 °C, combustível cortado); a 15 %: pendurada (não acende); sem combustível: não acende. A toda: 150 km/h, 0→100 em 9,1 s, N2 99,9 %, EGT 631 °C, 434 L/h, imersão média da hélice 0,48. Sem carga a toda: o governador segura o N2 em 103 %. Virou: ninguém na água (habitáculo fechado) e a turbina apaga. Carretinha (`node tests/debug-trailer.ts turbina`): sobe e prende a cinta, sem avaria. No navegador: a mesma sequência (acende aos ~5 s, marcha lenta aos ~22 s), 147 km/h a toda com N1 98 % e EGT 630 °C; menu com as 4 embarcações, sem erros no console |
| Lancha rápida AR-9, dois V8 (v0.47–0.47.1) | dois bancos: com o 1º já ligado, o arranque do 2º não mexe no banco 1 (13,5 V); banco de boreste zerado: só bombordo pega; só bombordo ligado 3 min: 54 °C contra 29 °C do desligado, e o banco de boreste não carrega (−0,3 A); no navegador, as duas hélices emitem (1,1 m entre os jatos), esguicho 0. 8,6 m, 2.500 kg seca, 2 × 300 hp (rabetas a ±0,55 m do centro): máx. **96,6 km/h**, 0→60 km/h em 4,3 s, os dois motores no mesmo giro a toda (0 rpm de diferença), 210 L/h a pleno; **empuxo diferencial** (BB em ré 45 %, BE à frente 18 %) por 10 s: gira 69° para bombordo e se desloca só 3 m; invertido: 69° para boreste; só o motor de boreste a 60 %: 49 km/h e a proa cai para bombordo (3 °/s); chave liga os dois **um de cada vez** (o 2º pega 1,5 s depois do 1º); largada com a bateria a 60 %: os dois pegam em 3,4 s, tensão mínima 10,3 V (banco de 100 Ah). Carretinha de 8,6 m (`node tests/debug-trailer.ts rapida`): sobe e assenta centralizada (0,00 m, 6,3°); sem levantar a rabeta, o pé raspa na rampa (motor 6 %). No navegador: os dois V8 pegam em sequência, Z por 8 s gira 32° junto ao píer, a toda 98 km/h com os dois a 4.940 rpm |
| Barco virado (v0.46) | casco inteiro: a bolsa de ar segura o barco virado (2.657 L de ar após 3 min, não afunda); casco 30 %: o ar escapa pelo furo e afunda em 41 s; casco 100 %: em 9 s; afundou: as 3 pessoas se juntam (no máx. 0,89 m entre elas); bote inflável virado e furado: não afunda |
| Barranco e cânion (v0.45) | a toda contra a parede do cânion: sobe no máx. 2,3 m (antes subia a parede até 13 m e ficava lá) e a gravidade traz o barco de volta à água em ~5 s; batida de frente a ~40 km/h: casco 92 %; parado numa encosta de ~35°: escorrega 6 m em 4 s |
| Ré e espelho (v0.43) | ré a toda em água calma: 9,0 km/h (antes ~25 km/h); lago, ré a toda CONTRA as marolas 30 s: 133 L entram e ficam; a FAVOR das marolas: 0 L; lago, ré a 50 %: 0 L; ondas fortes, ré lenta 60 s: 39 L; mar forte em círculo: até ~60 L/min pelos cantos de ré nas curvas |
| Superfície livre e drenos (v0.42) | lancha com 1.500 L: água calma, 3 min = flutua com 36 cm de borda livre; ondas fortes, 3 min = vira (a água solta corre para o lado baixo); 1.000 L com ondas fortes embarca +845 L em 3 min; alagada com 2.867 L, afunda com 3.852 L (calma); furo de 60 % equilibra com 209 L; ré a toda em água calma entra ~4 L pelos drenos |
| Jato da bomba (v0.41.1) | linha de emissão no referencial do barco: parado sai 0,21 m para fora em 0,31 s de queda e não vai para proa nem popa; andando (~29 km/h) curva 0,42 m para a popa e continua saindo para fora; saída em bombordo vai para bombordo |
| Alagar, afundar e jato (v0.41) | lancha (só o piloto, água calma): seca 64 cm de borda livre; borda livre < 20 cm com ~2500 L; ALAGADA/inavegável (borda de ré na linha d'água) com 3475 L; AFUNDA com 3884 L (a água passa a entrar pelo espelho sem parar e o peso passa do empuxo máximo do casco, 8,5 t); afundou: motor desligado, pessoas na água, o barco desce. Bote inflável cheio até o topo dos tubos (1070 L): não afunda. Furo de 60 % por 10 min sem bomba: a água iguala o nível de fora (892 L) e o barco não afunda. Bomba: 0,55 L/s com ~0,8 m de coluna; jato sai a 0,84 m/s |
| Entrada de água e bomba (v0.40) | bomba de ~750 GPH: 0,82 L/s, −3,8 A. Furo (orifício): casco 17 % entra 0,47 L/s e a bomba dá conta (máx 6 L); 60 %: 200 L em 2 min, a lancha afunda 1,8 cm; 100 %: 241 L em 1 min. Borda/espelho (vertedouro): água calma, ré a toda: 0 L; lago, ré 50 %: 8 L; ondas fortes, ré lenta: 8,5 L; ondas fortes, ré 50 %: alaga (900 L em 30 s). Mar forte navegando em círculo: 0,5–7 L (respingos) |
| Alternador (v0.39) | lenta (750 rpm): +9,2 A, 1 min recupera 3,0 % da bateria; cruzeiro com a bateria a 70 %: +21 A (a corrente cai perto da carga cheia); em lenta a bomba do trim (30 A) derruba a tensão 0,62 V; em cruzeiro o alternador de 35 A cobre o trim (0,00 V) |
| Fundo do lago (v0.38) | centro e a 100 m dele: 7,0 m (antes 2–3,3 m); mar forte, 1 min em círculo no meio do lago a 30/60/100 %: avaria do motor 0 % na lancha e no bote (antes a lancha chegava a 100 % e 57 %) |
| Vento (v0.36) | sem vento: deriva 0; rajadas proporcionais ao nível; deriva da lancha parada cresce com o nível; tempestade (~37 nós): banda 2,9°, a proa cai a sotavento e em regime a lancha deriva a 1,42 m/s com 4° de desvio do vento; ancorada com ~5:1 não ara; com 6 m (~1,3:1) garra 23,6 m em 1 min |
| Booster 10 Ah / 200 A (v0.35) | com a bateria zerada dá 20 partidas até esvaziar; alimenta o molinete (16 m de cabo em 20 s, gasta 1,52 Ah); partida + molinete recolhendo passam de 200 A e a proteção desarma; conectado com o motor já ligado continua conectado; 2 min em cruzeiro recarregam 3,3 Ah |
| Amperímetro, porão e âncora (v0.34) | amperímetro: −0,3 A desligado, −170 A na partida, −30 A no trim, +14,7 A em cruzeiro. Âncora (fundo de 3 m): 16 s pagando = 12,8 m, molinete −27 A; ré lenta 30 s: unha e segura; filame ~4:1 com ré a 50 % por 15 s ara só 0,33 m; com 1,4:1 garra 11 m; recolhendo puxa o barco (pico −70 A) e guarda; bateria zerada: só o relé; bote à mão: 7 m em 10 s, 0 A. Porão: casco 30 % entra 0,33 L/s, a boia liga a bomba (1,23 L/s, −4,8 A), máx. 6 L, alarme; casco 100 % entra mais que a bomba (97 L em 2 min) e a água pesa; bote sem bomba: 19,7 L em 1 min |
| Booster e largada (v0.33) | largada com a bateria a 60 %: pega em 2,92 s; o booster se desconecta sozinho quando o motor pega; booster cheio dá 3 partidas com a bateria zerada (a 4ª não vai) e fica em 0 %; 1,5 min em cruzeiro o recarrega para 99 %; em marcha lenta não recarrega |
| Bateria zerada, jump start e neutro (v0.32) | zerada: 10,19 V em repouso; trim/tilt parado (0,000°), só o relé estala (1,5 A); partida recusada. Com o jump start: 12,52 V, o trim volta a mover (5,7° em 1,5 s), o motor pega em 1,97 s e 1 min navegando recarrega 4,8 %. Neutro: sem o botão o acelerador é ignorado (750 rpm); com N segurado o giro vai a 3000 rpm (limite), empuxo 0 N, 0,00 km/h; F só engata 0,64 s depois, com o giro baixo |
| Embarque no píer (v0.31) | largada amarrada na vaga (lancha e bote): 2,30 m de água; lotado e amarrado 30 s: desloca 0,17 m (lancha) / 0,25 m (bote), sem avaria; soltando e saindo a toda: folga do pé ao fundo 0,56 m / 0,87 m, sem avaria |
| Rampa e carretinha (v0.16) | rampa com 12 % (1,20 m em 10 m) e linha d'água no início; piloto automático simples (lenta engatada + toques, ~2–4 km/h) a 0,4 m do eixo: lancha encaixa em 16,9 s e bote em 16,1 s, centralizados (0,00 m), inclinados como a rampa (6,7°), sem adernar (≤0,6°), física estável; com a cinta presa e o motor desligado não escorregam (≤3 cm em 20 s). Muito desalinhada (1,5–2,5 m), a lancha não encaixa com esse piloto automático (vira devagar em baixa velocidade); o bote encaixa |
| Emborcamento (v0.14–0.15) | bote com 2 pessoas virado à força: detectado, 2 pessoas na água, motor desligado (kill switch), −160 kg no barco, colete a 5 cm da linha d'água, pessoas fora do casco; em 30 s nadaram até o barco (a 0,54 m do casco, nenhuma dentro) e pararam de nadar; sem piloto, acelerador/direção/trim não mexem o barco e P responde "noPilot"; R volta tudo ao normal. Trim manual do bote: recusado acelerando, aceito deslizando sem acelerar |
| Bote de apoio (v0.13) | 202 kg com o piloto e 6 L; banda de 1,8° com o piloto em boreste; máx 43,8 km/h (planando), 0→30 em 3,4 s, 5,5 L/h; curva a toda com a cana: roll máx 2,9°, fica de pé; lotado (3): 33,3 km/h; ondas fortes lotado: up.y mín 0,85. Trim manual: começa no pino 2, E → pino 3 (+4,0°) de forma progressiva (1,75° no meio do caminho), E de novo → tilt 70° (35° após 0,6 s), hélice fora d'água, sem corrente de bomba; Q volta ao pino 1 (−4°); andando, a troca é recusada. Sem bateria (0 V); corda: pega em poucas puxadas |
| Bateria e partida (v0.12) | apito 1,1 s; bateria boa: arranque 256 rpm, 10,5 V, pega em ~2,2 s (com o apito); 65 %: pega em ~2,6 s; 40 %: 118 rpm, não pega em 4 s; 10 %: não pega; 12 partidas seguidas: −12 %; 40 s de tilt com o motor desligado: −10 % e arranque cai para 172 rpm; 1 min navegando: +4,8 % |
| Carga | só piloto + 30 L: 1132 kg; lotada + 120 L: 1439 kg. Lotada afunda 2,9 cm a mais, faz o 0→60 em +3,0 s e perde 6,4 km/h de máxima; 2 na popa: a proa sobe +0,74° parada; piloto sozinho em boreste: banda de 0,48° para boreste; com o carona em bombordo: 0,0° |
| Sistemas do motor | 2 min a toda: 1,82 L, 0,0333 h no horímetro, 60,8 °C, 14,2 V. Recolhido e ligado: proteção aos 28 s, desliga sozinho aos 60 s, partida recusada quente, abaixo de 90 °C após 3 min. Sem combustível: morre e não pega; bateria em repouso 12,6 V |
| Ignição | desliga em movimento; desligado, empuxo 0 mesmo acelerando; RPM vai a 0; partida engatado é recusada; em N dá partida e pega na lenta (750–1200 rpm) |
| 5. Manete | de cruzeiro para N: empuxo 0 e < 1 km/h em 27 s; a hélice gira **solta** (~990 rpm 1,5 s depois do N) e para junto com a lancha. F em lenta: 5,0 km/h a 750 rpm. R em lenta: 2,8 km/h para trás. No navegador: 1 toque W = F a 4 km/h; segurar = 45 km/h; 1 toque S = N; 2º toque = R lenta; segurar S = ré acelerando |
| 6. Ondas e correnteza | ondas fortes (×2,5): roll ≤ 30°, não emborca; deriva com correnteza de 1,6 m/s: 1,54 m/s |
| Lago | flutua no spawn; a toda contra a margem, encalha e para sem atravessar o terreno |
| Parasail, lago, cânion, pátio, boia (v0.74) | parasail: engata perto, não engata longe, espera na plataforma esticando a corda, decola a 50 % sem cair, 19,1 m, 1,9 kN, velame 100 %, sem bater no fundo, a lancha anda 26 km/h mais devagar, a toda 28,6 m, descida 3,86 m/s, pousa na água a 3,9 m/s, devagar cai da plataforma na água e o velame murcha, a toda decola da água, soltar na plataforma = volta, nada 15 m até o píer em 19 s; lago 3,20× o da v0.66; cânion: nenhum trecho raso, mar a −28 m depois da foz, correnteza +1,0 m/s, a lancha sai no mar sem bater; boia: curva fechada a 60 % aguenta, a toda cai (3,26 g) |
| Desempenho (v0.73.1) | navegador (méd., 1569×1304): píer 27 → ~56 fps; boia em curva 40–51 fps; Node: passo da lancha na própria esteira 5,9 → 0,16 ms, mesma altura (Δ 0,000 mm); todos os critérios anteriores passam |
| Boia rebocada (v0.73) | píer da boia: 2,30 m de fundo na ponta, 100 m do principal; longe não engata, perto engata e a pessoa vai na boia; reta a 60 %: boia 0,1 km/h da lancha, corda 932 N, 19,8 m, sem queda; a lancha anda 11,6 km/h mais devagar rebocando; curva 0,6: aguenta; curva fechada: cai ("curva"); nadou e subiu; passeio continua a 50 km/h; soltar longe = solta; pulo −4,5 m/s cai, −1,5 m/s não; soltar no píer = pessoa no píer; moto aquática e ekranoplano engatam |
| Anfíbio AR-A (v0.72) | parado: roll 0,5°, borda 0,38 m; decolagem (2 pessoas) 24,1 s a 108 km/h no critério (rodando a 90 km/h); 60 s depois a 103 m subindo a 117 km/h, fora do efeito solo; degrau: pitch 10,8° molhado; LVL: 2,3° (ligado) × 68° (desligado); aileron 1 s: 36°, vira 113° à direita; puxar/soltar: mín. 11,1 m; planeio de 150 m: 62 s, toque −2,8 m/s, 0 % de avaria; estol avisado; partida a frio ok |
| Oceano (v0.71.1) | fundo a −30,00 m a 5 km e em (−4 km, 6 km); borda da malha −30,00 m; lago central −7,00 m; AR-6 a x = 2,6 km: mesma altura do lago (Δ 0,000 m), 30 m de fundo, 78 km/h a toda |
| Força ×4 (v0.71) | empuxo ×4,000 no mesmo instante (AR-6, AR-J, AR-P); AR-6 a meio acelerador: 0→30 em 1,40 s, máx. 94 km/h, não vira; a pleno capota de ré (esperado); carro 2,00× mais rápido |
| Ekranoplano AR-W: ailerons além do estol (v0.70.2) | manche 0,8: α 15,7° (além do estol) e D → +19,6° de roll (antes: −8,4°) |
| Ekranoplano AR-W: comandos e água (v0.70.1) | manche puxado 1,2 s: nariz +10°; ailerons sem leme: roll 8,4° com o leme a 0°; voando: `wet` 0,00, colchão de ar 0,73, onda da esteira 9 % da do casco na água |
| Ekranoplano AR-W (v0.70) | efeito solo: ×2,65 a 0,3 m, ×1,007 a 6 m; induzido ×0,57 a 0,5 m. Parado: roll 0,3°, asa a 0,29 m. Decola em 9,7 s a 83 km/h; voo a pleno 148 km/h, asa 1,36–1,91 m, pitch ±0,3°, 5409 rpm, turbo 0,61 bar, 38 L/h; curva 5,2°/s com 13,9° de roll; profundor todo puxado: máx. 1,46 m e ESTOL aceso; solto a 12 m perde 12,9 m em 8 s; motor cortado pousa em 6,5 s sem avaria; asa dobrada não decola. Injeção: partida a frio a 60 %, 3,0 bar; uma LANE = 98 % do empuxo; sem LANE para ("ecu"); uma bomba basta; sem bomba apaga ("fuelpress"); START sem LANE não pega; E/Q = profundor. Vaga do píer pela meia-envergadura (3,5 m) |
| Lancha pantaneira AR-P (v0.69–0.69.2) | frio sem primer não pega (falha "prime"); 3 bombadas pega em 1,2 s; 9 bombadas afoga; mistura em corte não pega e apaga o motor ligado; um magneto: −103 rpm a pleno; mistura 0,8: −5,6 L/h; magnetos OFF param; trim sem ação (0°, 0 A); P frio pega; largada a 60 % pega em 2,2 s; lenta empurrando 4,5 km/h, sempre em F, borda 0,38 m; a toda 88,4 km/h a 2434 rpm, 0→40 4,4 s; sem cavitação/ventilação; pedindo R segue a 89 km/h para a frente; curva a toda derrapando 3,6 m/s, 11,1°/s, roll 3,2°, não vira; motor desligado com os lemes todos: 0,0°; partida sem N; 50 % + lemes quase parado: 20,2°/s; refrigerado a ar; barranco de lama/capim: 12,6 s no seco, avaria 2 %, 30 km/h; carretinha da caminhonete |
| Moto aquática AR-J (v0.67–0.67.1) | compressor 1,04 bar a toda, 0,007 bar na lenta; luz do iBB: apagada em F, FREIO freando a toda, RÉ parada em R, NEUTRO em N; navegador: S segurado a 107 km/h → FREIO, 53 km/h em 1,5 s; soltar → F; toque → N; parada: CG −0,03 m da água, borda 0,25 m; a toda 108,3 km/h a 7880 rpm, 0→60 2,7 s, 0→100 7,1 s, 72 L/h; curva a toda 29,2°/s sem virar; iBB de 102 km/h a < 5 km/h em 4,2 s e depois ré; N com o guidão todo: 0,2° em 6 s; lenta + guidão 10,6°/s; N acelerado: empuxo 0, rotor a 7478 rpm; no ar: empuxo 0, giro 7951 rpm; ECO 55 % / 89,9 km/h; lotada 101,5 km/h; cordão solto não liga, puxado desliga; START pega em 1,5 s (60 %); central dorme em 30 s; casco selado 40 s lotada em ondas fortes: 0,0 L; sifão 6,1 L em 30 s (= contrato); virada: desvira em 4,5 s, piloto a bordo com o cordão, liga de novo; carretinha 3,9 m no carro |

Resultado: **982/983 OK + 1 KNOWN** (v0.84.0). Na v0.10, o peso do piloto na posição real (boreste, acima do CG) aumentou o roll em curva com ondas fortes; o `bankCoef` foi para 1800 e o `rollDamping` para 15000, com 1 limitação conhecida (abaixo). Na v0.2 a hélice foi para 0,5 m atrás do espelho, como no modelo visual, e o esterço máximo em alta velocidade caiu de 13° para 11°.

### Navegador (Chrome, Windows 11, WebGL2, `q=med`, ~1370×896)

- A cena fica pronta em **~450–840 ms** no servidor de desenvolvimento local (v0.2). Na v0.48, com as 4 embarcações e o mundo completo, **2,7–6,8 s** no servidor de desenvolvimento (Vite sem bundle; inclui compilar os shaders).
- v0.48.2 (Chrome automatizado pela extensão, 1775×1218, `med`, 388 malhas ativas): **27–45 FPS** parado no píer, com bastante variação entre medições na mesma máquina; a fumaça da turbina no acendimento (~850 partículas) custou ~2 FPS (45 → 43). Precisa ser medido de novo sem a automação ligada.
- v0.1: **~86 FPS** navegando a 66 km/h. A física custa **0,14 ms/frame**.
- v0.2 (reflexo planar, mapa de esteira 512², PBR): **~85 FPS** a 1775×1161, com 94 malhas ativas.
- A convenção de quaternions da simulação bate com a da Babylon (verificado em `__aqua.checkConvention()`).
- Funcionou: aceleração, planeio, curva com esteira curvando, câmera de cockpit, HUD com dados reais e UI touch (`?touch=1`).
- **Ainda não medido**: celular real, WebGPU, aquecimento e memória (testes 9 e 10 do GDD).

## Limitações conhecidas (honestas)

1. **Ângulo de planeio baixo**: em velocidade final a lancha roda com ~0,6° (uma lancha real roda com 3–5°). O pico do hump (8°) está correto. O teste marca isso como `KNOWN`.
2. **Trim × velocidade invertido**: trim − deixa a lancha *mais rápida* no modelo. Na prática, um trim + moderado costuma ganhar velocidade. A atitude responde corretamente ao trim. Próximo passo: modelo de comprimento molhado (Savitsky) no lugar da saturação por ponto.
3. **Bundle grande**: 6,6 MB (1,5 MB gzip) no arquivo principal e 7,7 MB no total (v0.48.2), porque importa `@babylonjs/core` inteiro. Dá para otimizar com imports por caminho na fase P5.
4. Em `low` não há reflexo planar (só o céu). Sem dia/noite nem chuva (o vento existe desde a v0.36, sem ondas de vento no lago).
5. Colisão por pontos: um objeto fino entre dois pontos de contato pode atravessar o costado.
6. ~~**Rolagem em ondas fortes com água no porão**~~ — **resolvida na v0.77.2** (bomba de 2500 GPH: 31,5°). Histórico (v0.46.1, era KNOWN no teste 6): desde a v0.43 a lancha embarca 200–330 L nesse cenário (curva a 80 % no mar forte) e o peso extra deixa os picos de rolagem em ~40–42° (sem água: 32,9°). Ela não emborca. O GDD não fixa número para o teste 6; o limite de 40° era nosso.
7. **AR-9 sem chave de paralelo de baterias** (v0.47.1): cada V8 tem o seu banco; com o banco de boreste zerado só o motor de bombordo pega e não há como ligar os dois bancos (barcos reais têm a chave de emergência). O jump start liga só no banco de bombordo.
8. **Painel 3D da AR-9 e da AR-10 é o da AR-6** (velocímetro até 100 km/h e conta-giros). Os instrumentos certos (dois conta-giros; N1, EGT, torque, N2, óleo) estão só no HUD.
9. **Turbina**: modelo de desempenho simplificado (curvas de N1, EGT e torque calibradas para o comportamento esperado, não tiradas de um manual de turbina). O sistema de 24 V é o mesmo modelo elétrico de 12 V com a escala ×2/÷2 na telemetria. A hélice de superfície usa a imersão como única variável (sem modelo de ventilação por pá); o trim + não deixa a AR-10 mais rápida (mesma causa da limitação 2).
10. ~~Combustível, danos e porão ainda não existem~~: resolvidos (v0.9, v0.18, v0.34–v0.41). O empuxo é por 6 pontos de área constante: bate com o volume do casco desenhado até a borda, mas não modela compartimentos estanques separados (a água de dentro é uma carga só).
11. ~~A física não sente a esteira~~: resolvido na v0.5 (`WaterWithWake`). A espuma continua só visual.
12. ~~Adesivo "60" × física de 150 hp~~: resolvido na v0.7 (o adesivo lê `enginePowerHp`).
13. As bolhas são partículas desenhadas antes da água. Com a água vidro e muito transparente, a profundidade delas é aproximada.

## Próximos passos (POC 1)

- [ ] Medir em celular Android/iOS real (FPS, aquecimento) e WebGPU
- [ ] Corrigir o ângulo de planeio e o efeito do trim na velocidade (limitações 1 e 2)
- [ ] Reduzir o bundle (imports por caminho) e medir o tempo de carregamento em produção
- [x] Publicar o `dist/` (GitHub Pages) para testar por URL no celular (`npm run deploy`)
- [ ] Voltar o combustível inicial ao valor de jogo (hoje 5 L na lancha e no bote, 20 L na AR-9 e 120 L na AR-10, temporários para testes) e calcular o valor da AR-9 e da AR-10
- [ ] Painel 3D próprio da AR-9 (dois conta-giros) e da AR-10 (instrumentos de turbina) e chave de paralelo de baterias na AR-9
- [ ] Botões touch para o empuxo diferencial (Z/X) da AR-9
- [ ] Atividades do GDD (wakeboard, esqui, boia, parasail, banana boat, passeio, desafios): hoje só na ilustração da splash
- [ ] Tradução para inglês (o seletor já existe, com o selo SOON)
- [ ] Gravar vídeo do roteiro de testes para a matriz comparativa
