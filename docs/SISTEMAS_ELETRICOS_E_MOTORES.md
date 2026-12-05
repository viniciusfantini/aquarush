# AQUA RUSH — Sistemas elétricos e de motores (referência para qualquer IA ou dev)

Este documento descreve **toda a lógica** dos sistemas elétricos, de combustível, de arrefecimento, de partida e
dos motores das 6 embarcações da POC 1 (Babylon.js, `pocs/babylon`), como estão no código na **v0.67.0**. Serve
para continuar o trabalho em outra IA/ferramenta ou portar para Unity/Unreal sem precisar redescobrir as regras.

> Fonte da verdade = o código. Se divergir, vale o código e este arquivo deve ser corrigido.
> Arquivos: `src/sim/engineSystems.ts` (combustível, temperatura, bateria, alternador, booster, GPU, barramento),
> `src/sim/turbine.ts` (turbina a gás + FADEC), `src/sim/boat.ts` (motores `EngineUnit`, partida, chaves,
> roteamento de baterias, porão), `src/sim/anchor.ts` (molinete), `src/sim/params.ts` (parâmetros = contrato entre
> as POCs). Testes: `tests/sim.test.ts` (`npm run test:sim`, hoje **629/631 + 2 KNOWN**).

---

> **Diagrama elétrico da AR-10 (PDF, 3 folhas A3):** [`docs/diagramas/AR-10_diagrama_eletrico.pdf`](diagramas/AR-10_diagrama_eletrico.pdf) —
> fontes, barramento 24 V, cargas, FADEC, sensores, atuadores, anunciadores e limites. Regerar com
> `python docs/diagramas/gerar_ar10_eletrico.py` (precisa de `pip install reportlab`) ao mudar a lógica.

## 1. Regras gerais (valem para tudo)

1. `src/sim/**` não importa Babylon: roda no Node (testes). A física roda a **120 Hz** em passo fixo.
2. O HUD, os painéis e o áudio **só leem a telemetria** (`BoatTelemetry`). Nada decorativo.
3. Comandos chegam por `VehicleInput` (teclado/toque) ou por métodos explícitos do `Speedboat` chamados pelos painéis
   (`setKey`, `batterySel`, `bilgeMode`, `choke`, `systems.fuelValveOpen`, `turb.setSwitch`…).
4. **Modelo elétrico em "equivalente 12 V".** Todas as contas são feitas como se o sistema fosse 12 V. Num sistema
   24 V (`nominalV: 24`, AR-10) a telemetria mostra **tensão × 2** e **corrente ÷ 2** (mesma energia). Quem precisa
   da escala 12 V (buzina, luzes, LEDs) usa `V × 12 / nominalV`.
5. **Escala de tempo da bateria:** `batteryTimeScale = 10` (carga/descarga 10× mais rápidas que o real, para o efeito
   aparecer numa sessão).
6. **Posição de chave ≠ energia.** As chaves elétricas ficam onde o piloto deixou, mesmo sem bateria; só o **LED**
   (espia) acende quando a função está energizada. Registros de combustível são mecânicos (seletores rotativos).

---

## 2. As embarcações (o que muda nos sistemas)

(O ekranoplano AR-W — 7ª, v0.70 — e o anfíbio AR-A — 8ª, v0.72 — estão na seção 10e; o barco elétrico com foils AR-E — 10ª, v0.80 — na seção 10f; o long-tail AR-T — 11ª, v0.81 — na seção 10g; a tabela abaixo cobre as outras.)

| | AR-6 lancha (`lancha`) | AR-3 bote (`bote`) | AR-J moto aquática (`jetski`) | AR-9 rápida (`rapida`) | AR-10 turbina (`turbina`) |
|---|---|---|---|---|---|
| Motor | popa 4T 150 hp | popa 15 hp de cana, **carburado** | 3 cil. 1,8 L com **compressor**, 300 hp, ligado **direto ao rotor do jato** | 2 × V8 de centro com rabeta (300 hp cada) | turbina a gás de eixo livre ~1100 shp |
| Partida | elétrica (chave/P) | **corda** (`electricStart: false`) | botões **START/STOP** + **cordão de segurança** (`startStop`) | elétrica, **uma chave por motor** | FADEC ou manual por chaves |
| Elétrico | 12 V, 1 banco 50 Ah | **sem bateria** (`hasBattery: false`) | 12 V, bateria AGM 30 Ah, **sem chave geral** | 12 V, **2 bancos de 100 Ah** (um por motor) | **24 V** = 2 × 12 V em série (150 Ah eq.), seletor **OFF/BUS/BOTH** + chave **BAT** (mestre do barramento) |
| Arranque | 170 A | — | 95 A (com redução) | 200 A cada | starter-gerador (350 A eq.) |
| Alternador | 35 A (27 % na lenta) | — | estator 30 A (30 % na lenta) | 35 A por motor | gerador 120 A eq. (80 % já na lenta), chave **GEN** |
| Linha de combustível após o registro | 0,08 L | 0,04 L | 0,03 L (**sem registro**) | 0,2 L | 0,3 L |
| Ajuda externa | jump start 10 Ah/200 A | — | jump start | jump start | **GPU da doca** (28 V) |
| Bomba de porão | 1500 GPH (5,5 A) | não tem | **sifão do jato** (0,3 L/s a pleno ∝ rpm, sem corrente) | 1500 GPH | 1500 GPH |
| Molinete da âncora | 60 A | à mão (0 A) | à mão (fateixa 15 m) | 60 A | 70 A eq. (= 35 A reais em 24 V) |
| Temperatura | água (termostato 58 °C) | água | água (pressão do jato) | água por motor | **óleo da turbina** (sem corte automático) |

Largada (todos): atracada na vaga do píer, motor desligado (turbina fria), chaves em OFF, bateria 60 %, combustível
temporário (`START_FUEL` em `main.ts`: 5 L lancha/bote, 30 L AR-W, 40 L AR-A, 10 L AR-P, 8 L AR-J, 20 L AR-9, 120 L AR-10). O bote sai com o motor frio (24 °C).

---

## 3. Bateria, alternador e barramento (`EngineSystems`)

### 3.1 Bateria (chumbo-ácido)
- **Tensão em repouso** pelo estado de carga (SOC): `restV = 12,7 − 0,9·(1−soc) − 1,6·(1 − smoothstep(0, 0,15, soc))`
  → 12,7 V cheia, ~12,2 V a 50 %, ~11,9 V a 15 %, despenca abaixo disso (zerada ≈ 10,2 V).
- **Resistência interna** cresce ao descarregar: `R = (0,009 + 0,03·(1−soc)²) · (50 / Ah)` Ω (+ 3 mΩ de fiação).
  Bancos maiores têm R menor.
- **Tensão sob carga:** `supplyV(A) = fonte.v − max(0, A − alternador)·fonte.r`.
- `canStart()`: `"fuel"` se tanque < 0,05 L; `"battery"` se `supplyV(5) < 10,5 V` (nem o relé arma);
  `"overheat"` se a temperatura > `protectC`.
- **Trim elétrico** só gira se `supplyV(40) ≥ 9 V`; senão só o relé estala (`telemetry.trimRelay`).

### 3.2 Alternador
- Carrega com o motor ligado acima de 550 rpm, com o relé `genOn` fechado e alternador presente.
- Capacidade: `altMaxA · (altIdleFrac + (1−altIdleFrac)·smoothstep(750, 3000, rpm))` × nº de alternadores.
- A bateria aceita `3 + 60·(1−soc)` A além das cargas → o alternador fornece `min(capacidade, cargas + aceitação)`.
- Regulador: 13,6 V na lenta → 14,2 V acima de 3000 rpm.

### 3.3 Cargas no barramento
`drain = (luzes ? 2,5 : 0,3) + trim + aux (molinete + bomba de porão + periféricos da turbina) + arranque·starterLoad`.
O **amperímetro** é `batteryA` (+ carregando, − descarregando).

### 3.4 Barramento com até três fontes (relés)
- **Mestre do barramento** (`busOn`, só a AR-10: chave BAT **e** seletor fora de OFF) — sem ele nenhuma fonte chega
  ao barramento (`source` = 0 V, `extOnline` falso, o gerador não carrega). Nos barcos a pistão é sempre true.
- **Bateria** (`batteryOn`) — a bateria no barramento.
- **GEN** (`genOn`) — o alternador / starter-gerador.
- **GPU** (`extOnline` = GPU estável **e** relé EXT PWR fechado).

`batteryV` é a tensão **do barramento**. Com a bateria fora: o barramento fica só com a GPU ou com o gerador girando
(13,8 V eq.); sem nenhuma fonte, 0 V. Com a bateria fora ela não carrega nem descarrega.

### 3.5 Jump start (AR-6, AR-9) — tecla J
Booster de **10 Ah / 200 A** (12,9 V, 12 mΩ) em paralelo com a bateria; fornece as cargas enquanto ligado; acima de
200 A a proteção desarma (`jumperTrips`); desconecta sozinho quando o motor pega (`jumperAutoOff`); recarrega em
cruzeiro (rpm ≥ 2000 e folga de alternador ≥ 10 A) a ~10 A.

### 3.6 GPU da doca (só AR-10) — tecla J, só atracada na vaga do píer
- É um **gerador a diesel**: estados `off → starting (4,5 s) → online → stopping (4 s sem carga) → off`.
- **Dois comandos:** o **cabo** (`gpu`, J, físico) e o **relé EXT PWR** (`extPwr`). Com `autoExt` (FADEC) o relé
  fecha sozinho com a GPU estável e a turbina parada/partindo, e abre na marcha lenta (`gpuAutoOff`); no manual é a
  chave EXT PWR.
- Fonte: 28 V reais (14 V eq.), 2,5 mΩ, não descarrega; fornece as cargas e ainda carrega a bateria (até ~40 A eq.).
- Retirar o cabo corta a energia na hora; o diesel roda mais 4 s e desliga. No FADEC o relé abre junto; no **manual** a
  chave EXT PWR fica onde o piloto deixou (sem cabo ou sem MAIN: sem efeito).
- Anunciador EXT PWR: verde = no barramento; âmbar piscando = GPU disponível fora do barramento (relé aberto ou sem
  MAIN); **vermelho piscando + alarme** = `extPwrFault` (manual, chave em ON sem a GPU conectada e o barco energizado).
- Telemetria: `gpuState`, `gpuA`, `gpuKw`, `extPwr` (online), `extPwrClosed` (relé).

---

## 4. Chave geral de baterias (`Speedboat.batterySel`)

| Posição | Um banco (AR-6, AR-10*) | Dois bancos (AR-9) |
|---|---|---|
| `off` | bateria fora do barramento | nenhum banco no barramento |
| `ind` | ligada (= ON) | **cada motor no seu banco**; a casa (luzes, trim, molinete, bomba) no BB |
| `bb` | — | o banco **BB** alimenta os dois arranques, os dois alternadores e a casa; o BE fica isolado |
| `be` | — | o banco **BE** alimenta tudo; o BB fica isolado |
| `both` | — | bancos em **paralelo**: depois do passo a SOC e a tensão se igualam (ponderadas pela capacidade) |

\* Na AR-10 o seletor é outro (abaixo).

### AR-10: seletor OFF / BUS / BOTH + chave MAIN (v0.59; MAIN desde a v0.60.2)
> No painel a antiga chave BAT chama-se **MAIN**: ela liga o barramento dos sistemas eletrônicos (`Turbine.master` →
> `busOn`), não a bateria. A **espia** da MAIN acende com a chave em ON **e** o barramento com tensão de qualquer
> fonte (baterias em BOTH, GPU, gerador). Abaixo, "BAT" = MAIN. O anunciador **BAT** do painel (v0.64.2) acende quando a bateria está **alimentando** o barramento (corrente de descarga > 1 A) e apaga quando o gerador ou a GPU assumem e ela passa a carregar. O anunciador **GEN** (v0.64.3, "cockpit escuro") acende enquanto o gerador está **fora** do barramento e apaga quando ele entra.

As duas baterias de 12 V ficam **em série** (24 V); por isso não há "1"/"2" (uma sozinha daria 12 V).

| Seletor | BAT ligada | Efeito |
|---|---|---|
| `off` | — | barramento isolado (`busOn` falso): nada funciona; com a turbina rodando, o solenoide fecha e ela apaga |
| `bus` | sim | baterias **fora**; o barramento fica só com a GPU (EXT PWR) ou com o gerador (turbina rodando com GEN). Sem GPU e sem gerador: 0 V |
| `both` | sim | as duas em série no barramento (24 V) + GPU/gerador se houver |
| qualquer | **não** | BAT é o **mestre do barramento**: desligada, nada chega a ele (nem GPU, nem gerador) |

No código (`updateRpm`, ramo da turbina): `bus = tb.master && sel !== "off"`; `usys.busOn = bus`;
`usys.batteryOn = bus && sel !== "bus"`; `usys.genOn = tb.generator && !tb.starter`. A largada é em `both`.
FADEC (`toggleIgnition`): sem `bus`, ou em `bus` sem a GPU estável → `"noPower"`.

- A temperatura e o combustível de cada motor continuam por motor; só a parte elétrica muda de rota.
- `bankFor(i)` = banco que alimenta o motor `i` (em `bb` → 0, em `be` → 1, senão o próprio). A partida e a tensão do
  arranque usam esse banco (`uelec`).
- **Partida pelo P** confere `bankFor(i).canStart()` de cada motor; recusa "bateria fraca" só se **todos** falharem
  (correção da v0.58: antes olhava sempre o BB, que em BE fica isolado com 0 V).
- Um banco isolado mostra no relógio a tensão da própria bateria (`restV`).
- `telemetry.houseV`: tensão real do barramento da casa (em BE é o banco de boreste) — luzes, buzina e LEDs.

### Chave geral em OFF com o motor ligado
- **Pistão (AR-6, AR-9):** o motor **continua ligado** — o alternador alimenta a ignição pelo barramento
  (13,6–14,2 V). A bateria para de carregar; o painel avisa do risco de queimar o regulador (load dump). Com o motor
  parado e a chave em OFF: sem partida, sem bomba de porão, sem luzes.
- **Bote:** magneto, sem bateria — nada muda.
- **AR-10:** seletor em **BUS** com o **GERADOR** ligado: a turbina segue (o gerador segura o barramento). Sem gerador
  e sem GPU o barramento cai; o **solenoide de corte de combustível** (normalmente fechado) perde a tensão e, depois
  de **0,3 s** sem barramento (`Turbine.unpoweredT`), fecha → a chama apaga. **BAT desligada** (mestre) ou seletor em
  **OFF**: o barramento cai na hora, mesmo com o gerador → apaga.

---

## 5. Combustível (`EngineSystems`)

- **Registro do tanque** (`fuelValveOpen`, seletor rotativo FECHADO/ABERTO, comum aos dois motores da AR-9).
- `lineL` = combustível na linha/filtro/cuba depois do registro. Fechado: o motor gasta a linha e morre
  (`stall = "fuel"`); aberto: a linha reenche a 0,05 L/s.
- `fuelFeed` = chega combustível (registro aberto com tanque > 0,005 L, ou linha > 0,0005 L). Todo lugar que
  decide "tem combustível" usa `fuelFeed`.
- **Engasgo:** perto do fim do tanque (0,1 % do tanque) ou da linha (20 %) o motor engasga em pulsos (`starving`).
- Sem combustível a partida é **permitida** (o arranque gira / a corda é puxada), mas o motor não pega
  (`startFail = "fuel"`).

---

## 6. Arrefecimento (motores a pistão)

- Com o motor ligado e a entrada d'água submersa: alvo = termostato + 6·carga (τ 90 s frio / 25 s regulando).
- Sem água (fora d'água, rebocado): alvo 135 °C, τ 40 s. Desligado: esfria para o ambiente (τ 420 s).
- `warnC` 85 °C (alarme) → `protectC` 90 °C (modo proteção, rotação limitada a `protectRpm` 2000; histerese até
  `warnC − 5`) → `shutdownC` 115 °C (desliga, `stall = "overheat"`).
- AR-9: um arrefecimento por motor (`systems2`); `coolantC` = o mais quente.

---

## 7. Motores a pistão: `EngineUnit` e partida

Cada motor é um `EngineUnit` (estado por motor: `engine` off/cranking/running, `rpm`, `gear`, acelerador, cavitação,
hélice, **`key`**). Os acessores do `Speedboat` apontam para o motor corrente dentro de `eachUnit`; fora do laço
o getter `engine` agrega (algum ligado = "running") e os setters valem para todos.

### 7.1 Chave de ignição por motor (v0.58) — `Speedboat.setKey(i, "off" | "on" | "start")`
- **OFF:** ignição desligada; se o motor estiver ligado/girando, para.
- **ON:** ignição ligada e **autoteste** (`testT` = 1,1 s, alarme apitando) **se** o banco do motor tiver
  `supplyV(2) > 9 V`; sem tensão, nada apita. **Energizar depois:** com a chave já em ON e o motor parado, quando o
  banco ganha tensão (chave geral ligada) o autoteste apita (`EngineUnit.keyLive` guarda o estado do passo anterior).
- **START** (momentâneo, com mola): só em N; gira o arranque **enquanto segurada** (`manualCrank`, sem o limite de
  4 s). Ao soltar o painel manda `"on"`: se não pegou, o arranque para e registra `startFail`.
- Engatado → `"needNeutral"`; sem piloto no posto → `"noPilot"`; avariado (≥ 95 %) → `"broken"`.
- AR-9: duas chaves (IGNIÇÃO BB / BE). Com a chave os arranques podem girar juntos (decisão do piloto; a tensão cai).

### 7.2 Partida pelo P (`toggleIgnition`)
- Ligado → desliga e põe as chaves em OFF.
- Desligado → (N obrigatório) confere os bancos, põe as chaves em ON, autoteste de 1,1 s e então cada motor entra no
  arranque; com dois motores **um arranque de cada vez** (`waitsToCrank`: o segundo espera 1,2 s e o primeiro
  terminar). Limite de 4 s por tentativa.

### 7.3 Arranque elétrico (física)
- Rotação do arranque pela tensão nos bornes: `260 · clamp((V − 7,5) / 3,1, 0, 1,05)` rpm (bateria boa ≈ 250 rpm).
- Abaixo de ~7,5 V só o solenoide estala (o áudio faz o "clunk").
- Pega quando as voltas de compressão (`crankRevs`) passam de `crankNeed` (3–5) **e** há `fuelFeed`.
- Falhas: `startFail` = `"dead"` (rpm < 40), `"weak"` (girou mas não pegou), `"fuel"` (girou sem combustível).

### 7.4 Corda (bote)
- Um puxão gira ~450 rpm por 0,5 s. Chance de pegar: carburado frio 15 % sem afogador / 80 % com; quente 85 % sem /
  30 % com (sem combustível nunca). Falhou → `startFail = "pull"`.
- **Afogador** (`choke`, mecânico): frio, sobe a lenta (+250 rpm); **quente (> 45 °C) com o afogador puxado**, a
  mistura fica rica (rotação × 0,72) e o motor **afoga em ~15 s** (`stall = "flooded"`).
- No painel: manete da corda (= P) e botão STOP.

### 7.5 Neutro, limitador, câmbio e proteção
- Acelerar em N (`VehicleInput.neutralThrottle`): teclado N + W, ou pelo painel — botão **N** da manete de topo
  (AR-6/AR-9: só arma em N, desarma ao voltar a N), punho da cana em N (bote), potência em N (AR-10).
  Sem limite próprio em N (removido na v0.60.4; vale o corte de giro `revLimitRpm`). Com dois motores cada manete acelera o seu (o `engineCmd` leva o acelerador).
- **Câmbio hidráulico** (`params.hydraulicShift`, só a AR-10): sem o motor rodando não há pressão nas embreagens — a
  marcha não engata e, se estava engatada, volta para N. Câmbio mecânico (popa, rabeta): engata até parado. Limitador de giro em pulsos acima de `revLimitRpm`.
- Passagem obrigatória por N ao trocar de marcha (`shiftTime`); lenta engrenada dá um empuxo mínimo.

---

## 8. Turbina a gás (AR-10, `Turbine`)

### 8.1 Parâmetros principais
idle N1 62 %, max N1 101 %, starter sozinho até 24 % N1, ignição + combustível a **12 %**, starter/ignição desligam a
**45 %**, EGT idle 480 °C, max 640 °C, **limite de partida 780 °C**, redline 700 °C, N2 100 % = 6000 rpm (redução 2,4 →
hélice 2500 rpm), 85–470 L/h, spool-down τ 9 s, óleo: alarme 110 °C, dano acima de 120 °C.

### 8.2 A física lê só as CHAVES
Chaves: `master` (MAIN), `boostPump`, `ignition`, `starter`, `fuelValve` (condição CORTE/LENTA), `generator` (GEN), `governor` (GOV);
mais o EXT PWR da GPU no `EngineSystems`.
- **Tudo é periférico do barramento:** funciona se houver tensão (`volts > 6`) — bateria, GPU ou gerador.
  A posição da chave fica (telemetria `starterSw`/`ignitionSw`); o funcionamento é chave **e** energia
  (`starter`/`ignition` na telemetria, `powered`).
- Periféricos consomem: bomba ~16 A eq., velas ~6 A, solenoide 1,6 A, FADEC/instrumentos 3 A.
- Combustível chega à câmara: válvula aberta **e** barramento há < 0,3 s **e** tanque **e** (bomba ligada ou N1 > 45 %).
- **Acende** com combustível + ignição + N1 ≥ 9 % depois de ~1,1 s. Acesa: acelera com o starter; sem starter só se
  sustenta acima de **40 % N1** (abaixo: rollback, esquenta). Chega à lenta (≥ 61,5 %) → `running`.
- Starter-gerador (sem embreagem): no **FADEC** o controle de partida corta o starter (a 45 %; "speed switch" de reserva
  a 60 %). No **MANUAL ninguém corta** — é o piloto: esquecido ligado acima de 60 % N1 gera o evento
  `starterOverspeed` (aviso), aquece **4× mais rápido** e o térmico desarma. Uso contínuo > 40 s (equivalentes) →
  superaquece e trava 60 s (`starterLockT`). O gerador só gera com o starter desligado.
- N2 (turbina livre): torque disponível ∝ gás·(2 − N2), carga da hélice ∝ carga·N2² (lei da hélice).

### 8.2b Governador do N2 e chave GOV (v0.64)
- Turbina livre sem carga (em N a hélice absorve ~12 %) dispara com pouco gás. O **governador** reduz o combustível:
  alvo de N1 × `clamp((103,5 − N2 − antecipação)/3)`, antecipação = 0,9 × aceleração do N2 (%/s) acima de 97 %, e
  **corte rápido** da potência `gas × clamp((105,5 − N2)/1,5, 0,05, 1)` (hélice de superfície ventilando em ondas).
  Resultado: em N a pleno, N2 ~103 % e N1 ~71 %; a toda com ondas, N2 ≤ ~105,5 %.
- **Chave GOV** (`governor`, só manual; o FADEC sempre governa): desligada, sem governador — em N o N2 dispara.
  Aviso de sobrevelocidade > 106 % (anunciador **N2 SOBREV.**). **Sem corte automático** (v0.64.1): acima de 106 %
  o desgaste sobe `(N2 − 106)/100` por segundo até a turbina travar (≥ 95 %, avaria). Luz **GOV** única (v0.64.4, também no
  HUD): âmbar acesa = chave GOV desligada; apagada = ligada; verde piscando = o governador está limitando (`govActing`).
  Luz **CHAMA** = fogo saindo do escape (`TurbineExhaustFx.fireRate` > 5, o mesmo cálculo que desenha o fogo).
  Ordem das luzes (v0.65): BAT, STARTER, IGNIÇÃO, GERADOR, GOV / EXT PWR, ÓLEO QUENTE, EGT ALTA, CHAMA, N2 SOBREV.
  Botão **TESTE** (ao lado do GOV, segurado): com energia no barramento acende todas as luzes e LEDs e toca o alarme
  de cautela (`TurbinePanel.lampTestOn` → `oilAlarm` no main).

### 8.3 FADEC (padrão) — camada que aciona as mesmas chaves (`fadecStep`)
1. `start()`: bomba ON, starter ON (não liga a BAT: ela é do piloto; sem BAT e sem GPU → `"noPower"`).
2. N1 ≥ 12 % → ignição + combustível. Não chegou em 20 s → aborta (`hungStart`).
3. Não acendeu em 10 s → aborta (`noLightOff`).
4. Acesa e N1 ≥ 45 % → starter e ignição OFF. EGT > 780 °C → aborta (`hotStart`).
5. Marcha lenta → GERADOR ON; com a GPU, abre o EXT PWR.
O piloto pode mexer na BAT mesmo no FADEC (`setSwitch("master")`).

### 8.4 Manual — defeitos reais (ninguém protege)
- **Partida molhada:** combustível sem ignição/N1 baixo acumula (`pooledL`) → labareda e pico de EGT ao acender.
- **Combustível cedo** (antes de 12 % N1, `earlyL`) → partida quente.
- **Rollback / pendurada:** desligar o starter abaixo de 40 % N1.
- **Sobretemperatura:** EGT > 780 °C desgasta (`wear`); ≥ 95 % → turbina **travada** (`seizedOn`, vira avaria).
- Starter superaquecido (40 s; acima de 60 % N1 conta 4×) — sem corte automático no manual.

### 8.5 Óleo e água de resfriamento
- `oilC`: calor ∝ N1 e potência; resfriamento pelo trocador de calor (água do mar) ∝ vazão acima de 70 °C + perda
  para o ar. **Sem corte automático:** acima de 110 °C alarme (luz + som); acima de 120 °C desgaste → avaria → trava.
- Bomba de água do mar **mecânica**: vazão ∝ N1 (3 L/s a 100 %), só com a tomada submersa (`coolingLps`), sai como
  jato no espelho.

### 8.6 Painel, START/CORTE e checklist (v0.62)
O painel de partida mostra sempre as 7 chaves. **START** (redondo verde, legenda AUTO-START, em cima do STOP; = P) = partida automática: se estava no
manual, `setFadec(true)` (sem ligar a MAIN) e o FADEC faz a sequência. **STOP** (redondo vermelho; "CORTE" nas versões anteriores): no FADEC
corta/aborta; no manual fecha o combustível e desliga starter e ignição. **Acionar qualquer chave (menos a MAIN) com
o FADEC no comando passa para o MANUAL** (`setFadec(false)`; sem proteção). O **CHECKLIST** (janela `ChecklistPanel`)
lista os passos FADEC e manual, marcados pela telemetria.

### 8.7 Ignição/P na AR-10
P = START/CORTE do FADEC (de novo aborta/corta); parado no manual, o P devolve ao FADEC e dá a partida. N1 > 8 % ainda
girando → `"busy"`.

---

## 9. Porão, bomba e molinete

- **Bomba de porão** (`bilgeMode`, alavanca de 3 posições ON/OFF/AUTO): ON liga mesmo seca; AUTO pela boia (> 6 L);
  OFF não bombeia. Só gira com tensão; corrente 5,5 A × (0,7 + 0,3·molhada). Vazão
  `Q = Qmax·(1 − H/shutoffHead)·f(V)`; jato `v = Q / área da saída`. Alarme de porão com a bomba jogando água ou
  água > 40 L. Áudio: zumbido do motor DC sempre que gira (mais agudo seca) + chiado do jato.
- **Molinete** (`anchor.ts`): corrente `motorA` (subindo × (1 + carga); descendo × 0,45); exige `supplyV(motorA) ≥ 9 V`,
  senão só o relé. AR-10: 70 A eq. (35 A reais).

---

## 10. Painéis (tecla Y) e chaves (`presentation/`)

- `systemsPanel.ts` (AR-6, AR-3, AR-9): seção **PARTIDA** (chaves OFF·ON·START por motor ou corda + STOP) e
  **SISTEMAS** (baterias rotativa, registro rotativo, afogador puxador, bomba 3 posições, luzes).
- `turbinePanel.ts` (AR-10, v0.62.7 — 700 px, em faixas): 8 relógios analógicos com faixas (N1, EGT, N2, torque,
  óleo psi, óleo °C, barramento, GPU A); anunciadores (BAT, EXT PWR, GEN, STARTER, IGNIÇÃO, CHAMA, EGT ALTA, ÓLEO
  QUENTE) em 4 colunas; a **botoeira de partida** (7 chaves numeradas: MAIN, EXT PWR, BOMBA COMB., STARTER com capa,
  IGNIÇÃO, COMBUSTÍVEL rotativo CORTE/LENTA, GERADOR) sempre à vista; **sistemas** (seletor de baterias OFF/BUS/BOTH,
  tanque rotativo, bomba de porão) com a seção **START (em cima, legenda AUTO-START) / STOP (embaixo)** ao lado;
  **manetes** (potência em T, marcha F-N-R hidráulica, buzina, trim) numa faixa embaixo; display de avisos no pé.
  No título: indicador FADEC/MANUAL (não é seletor) e o botão **CHECKLIST** (janela `ChecklistPanel`). A **GPU da
  doca não fica no Y**: é comando externo (J, na barra de atalhos à esquerda do HUD; estado no visor do carrinho).
  O aviso "SEM PRESSÃO" do câmbio hidráulico (manete engatada com a turbina parada) vai para o display de avisos.
- `switches.ts`: `toggle` (LED = `lit`, posição = `on`), `tri` (`armed` âmbar / `run` verde), `rotary`, `ignKey`
  + `bindKeySpring` (START com mola), `pull`, `rope`.
- **Avisos** de sistemas/motor (`sysToast` em main.ts): com o painel do Y aberto vão para o display do pé dele
  (`flash`, ~6 s); fechado, aviso normal do HUD.
- **Trim no painel** (`LeverControls.setTrim/updateTrim`): power trim (AR-6 TRIM/TILT, AR-9 rabetas juntas, AR-10
  transmissão de superfície) = botão basculante momentâneo (→ `input.touchTrim`, igual a E/Q) + barra (trim verde,
  tilt âmbar); bote = pino de regulagem (furos 1..N, T = tilt travado) com ▲▼.
- **Buzina** no painel (`input.panelHorn`, = B); no bote é **apito** (`audio.setHorn("apito")`, sem bateria).
- `dragPanel.ts`: janelas arrastáveis (posição em `localStorage`; o painel inteiro fica dentro da tela).
- Display de avisos no pé dos painéis (`setRd`, `.msg-rd`): caixa fixa, texto rola se não couber; tema por barco
  (`data-disp`): `lcd` (AR-6), `vfd` (AR-9), `grey` (bote), `glass` (AR-10). As leituras embaixo das chaves são texto simples. Bote: lanterna de mão (`lantern`), não chave.
- `levers.ts` (`LeverControls`, v0.59–0.60; `LeverCmd.neutral` = acelerar em neutro): manetes por tipo — `binnacle` (AR-6: manete única de topo, p ∈ [−1, 1], N em
  |p| < 0,12, lenta engrenada até 0,2, acelerador = (|p| − 0,2)/0,8), `twin` (AR-9: duas, independentes), `tiller`
  (bote: punho giratório + câmbio F-N-R), `turbine` (AR-10: potência em T + marcha). O painel é um **dispositivo de
  entrada**: `InputManager.setPanelLever(i, cmd, motores)` → `touchLever` (um motor) ou `panelLevers` → `engineCmd`
  (dois). Teclado/gamepad (W/S, N) retomam e limpam as manetes do painel. Trocar a marcha no câmbio separado volta o
  acelerador para a lenta (a sim só engata com `throttleActual < 0,12`).

---

- **Alertas do HUD** (`hud.ts`): reserva de combustível = aviso **laranja fixo** "RESERVA · x L" (mostrador normal);
  só **pisca** quando acaba ("SEM COMBUSTÍVEL", mostrador vermelho). Avarias de casco/motor: laranja fixo até 80 %,
  **piscando rápido** (vermelho/laranja) acima de 80 % (classes `.chip.warn.steady` / `.chip.warn.crit`).

---

## 10a. Partida em sequência pelo P (dois ou mais motores, v0.68.1)

- `toggleIgnition` faz o autoteste (1,1 s) e põe todos os motores desligados em `cranking`; `waitsToCrank` segura um
  motor enquanto um de índice menor estiver girando o arranque **ou** tiver pegado há menos de `Speedboat.STAGGER_S`
  (2,5 s, `EngineUnit.runT`). Enquanto espera, o arranque dele não gira e não puxa corrente. Na chave do painel
  (`manualCrank`) não há espera: o piloto decide.

## 10b. Abandonar o barco e pessoas na água (`boat.ts`, v0.63)

- **Barra de espaço** → `Speedboat.abandonShip()`: 1º toque, só os **passageiros** pulam (o piloto segue no comando);
  2º toque (ou sem passageiros), o **piloto** pula e o **corta-circuito** (cordão preso a ele) desliga o motor
  (`stall = "lanyard"`; na turbina = corte de combustível). Na **AR-10 virada** (habitáculo fechado, o piloto fica
  preso no cinto ao virar) é assim que ele sai da cabine.
- Na água (`updateSwimmers`): colete (centro ~5 cm abaixo da superfície), arrasto, correnteza; depois de ~1 s nadam
  até o seu lugar em volta do casco a até **~1,1 m/s** (`Speedboat.SWIM_MS`, v0.68.5). Só quem está junto do casco (< 0,6 m do lugar) acompanha o
  barco (segura o cabo de mão); longe, a pessoa fica parada na água e avança só o que nada.
- **Volta a bordo** sozinha (`occupants`, contador `reboarded`) a ~0,45 m do lugar, depois de 2,5 s na água, com o
  barco **de pé, não afundado e a até 3 km/h**. Barco virado ou afundado: ninguém volta (R recomeça).

## 10d. Lancha pantaneira AR-P (airboat, v0.69)

- **Motor de avião** de 6 cilindros opostos, ~260 hp, **refrigerado a ar** (a "tomada d'água" é sempre considerada ok:
  não esquenta fora d'água), 800–2700 rpm, ligado direto à hélice (`propGear` 1, **sem embreagem**).
- **Elétrica 12 V** como a da AR-6: chave de ignição (OFF · ON com autoteste · START), chave geral de 1 banco, registro
  de combustível. Bateria 50 Ah, arranque com redução ~120 A, alternador de 60 A (30 % já na lenta). Sem bomba de
  porão, sem luzes, sem trim. Pega em ~2,2 s com a bateria a 60 % (largada).
- **Magnetos, mistura e primer** (v0.69.2, `params.aircraft`): a ignição são os dois magnetos (não dependem da
  bateria — com a chave geral em OFF o motor segue); chave OFF · R · L · BOTH · START (mola). Um magneto só = queda de
  5,5 % no giro; OFF = o motor para. Mistura 1 = rica (partida e potência), ~0,8 = melhor força e −8 % de consumo,
  pobre perde força, < 0,15 = CORTE (apaga; é o desligamento normal). Primer: motor frio (< 40 °C) precisa de 2–4
  bombadas; > 6 (ou > 3 quente) afoga; girando o arranque o excesso sai; evapora em ~1,5 min. P = sequência automática.
- **Luzes de aviso no Y** (v0.69.1): IGNIÇÃO (ignição ligada com o motor parado; apaga funcionando — v0.69.3), PARTIDA (arranque), ALTERNADOR (motor parado com a chave
  ligada, ou `chargeWarn`), ÓLEO (pressão baixa = motor parado com a chave ligada), TEMP CAB. (`overheatWarn`; pisca
  em `protectMode`), COMB. BAIXO (`lowFuel`; vermelha sem combustível) (sem botão TESTE desde a v0.69.2). Acesas com a
  casa acima de ~6 V (esmaecem no arranque).
- **Partida sem neutro**: não há câmbio — a hélice gira assim que o motor pega (a lenta já empurra a ~4,5 km/h).
  `toggleIgnition`/`setKey` não exigem N quando `params.airProp`.
- Gasolina de aviação (0,72 kg/L), tanque de 80 L, 8 L/h na lenta, 70 L/h a pleno.

## 10e. Ekranoplano AR-W e anfíbio AR-A: motor de avião com injeção eletrônica (v0.70 / v0.72)

- **Anfíbio AR-A** (v0.72): o mesmo sistema da AR-W abaixo (LANE A/B, bombas 1/2, pressão, START, luzes da injeção),
  num boxer de **100 hp sem turbo** (`boostBar` 0 — o painel não mostra turbo), 5–27 L/h, tanque de 75 L, 12 V com
  bateria 30 Ah / arranque 110 A / geradores 30 A. Chave extra no Y: **NIVELADOR (LVL)** (`Speedboat.levelerOn`), que só
  comanda os ailerons; liga sozinho na largada. Bomba de porão de 2000 L/h.

- **Motor**: boxer 4 cilindros, turbo, **injeção eletrônica**, 141 hp a 5800 rpm (lenta 1700), redução de 2,43 para a
  hélice de 3 pás, cabeçotes arrefecidos a líquido com o radiador no pilone (a "tomada d'água" é sempre considerada ok,
  como no airboat: `airProp`). Sem magnetos, mistura nem primer (`params.efi` no lugar de `params.aircraft`).
- **Centrais LANE A / LANE B** (`Speedboat.ecuA/ecuB`, `setEcu`): cada uma injeta e acende sozinha. As duas = força
  normal; uma só = `1 − laneDrop` (2 %); nenhuma = o motor para (`stall "ecu"`) e não pega (`startFail "ecu"`).
- **Bombas de combustível 1 e 2** (`pump1/pump2`, `setFuelPump`) e **pressão da linha** (`fuelPress`, telemetria
  `fuelPressBar`): com energia (bateria acima de ~9 V sob carga, ou o motor girando — os geradores dele) e uma bomba
  ligada, a pressão sobe a 3,0 bar (τ 0,5 s); sem bomba ou sem energia cai (τ 0,7 s). A força é × smoothstep(1,0;
  2,5 bar) da pressão; abaixo de 1 bar o motor apaga (`stall "fuelpress"`); a partida exige > 2 bar
  (`startFail "pumps"`).
- **Partida**: chave de ignição sem chave física — o START do Y gira o arranque (mola) com a mesma lógica do
  `setKey`; não exige N (`airProp`). P = LANE A e B, bombas 1 e 2, autoteste (a pressão sobe durante ele) e arranque;
  P com o motor ligado = desliga as centrais e as bombas.
- **Elétrico 12 V**: bateria 30 Ah, arranque 110 A, geradores 30 A (40 % na lenta), chave geral de 1 banco e registro
  de combustível. Sem luzes, sem trim de motor (E/Q = profundor), com bomba de porão pequena (2000 L/h, 3 A).
- **Luzes de aviso no Y** (`SystemsPanelCaps.annunciators = "efi"`): LANE A e LANE B (âmbar = a central desligada com
  o sistema ativo), PRESS. COMB. (vermelha abaixo de 2 bar), ALTERNADOR, ÓLEO (motor parado com o sistema ativo) e
  COMB. BAIXO.
- Turbo: 0,7 bar no fundo (`supercharger.maxBar` — o mesmo relógio do compressor da moto). Gasolina 0,72 kg/L, tanque
  de 80 L, 6 L/h na lenta, 38 L/h a pleno. Largada fria (24 °C) com tudo desligado.

## 10c. Moto aquática AR-J: START/STOP, cordão, jato, ECO e desvirar (v0.67)

- **Partida por botões** (`params.startStop`): não há chave de ignição, chave geral nem registro de combustível. No
  painel Y, **START** segurado = `setKey(0, "start")` (acorda a central e gira o arranque; soltar = `"on"`); **STOP** =
  `setKey(0, "off")`. P faz o mesmo que nos outros barcos (`toggleIgnition`: autoteste e arranque). A central fica
  acordada com o motor parado e **dorme 30 s depois** (`EngineUnit.sleepT` → `key = "off"`). Só em N.
- **Cordão de segurança** (`Speedboat.lanyard`, `setLanyard`): o clipe fica no botão de parada e a outra ponta no
  pulso do piloto. Solto: `toggleIgnition`/`setKey(start)` devolvem **`"noLanyard"`** (`startFail = "lanyard"`);
  puxado com o motor ligado: desliga (`stall = "lanyard"`). O piloto indo para a água (pulo, queda, virada) solta o
  cordão; ao voltar ao banco ele o prende de novo (`ejectOccupants`/`updateSwimmers`). Vale para todos os barcos, mas
  só a moto mostra o clipe no painel.
- **Jato d'água** (`params.waterjet`): o empuxo depende da **grade de admissão** no fundo (`intakePos`) estar
  submersa (imersão 0..1 entre −3 e +6 cm); com ela no ar (pulando onda) o rotor suga ar, o empuxo vai a zero e o giro
  dispara. O rotor é ligado direto ao virabrequim (`propGear: 1`): gira em F, N e R e carrega o motor em qualquer
  marcha (sem rotação livre em N; consumo em N igual). A marcha é a **caçamba (iBB)**: N = empuxo líquido 0, R = ré e
  **freio** (pode baixar com o motor acelerado — sem a trava de acelerador do câmbio). O **bocal** é o leme
  (`gearcaseRudder: 0`): sem empuxo não há direção. O trim **VTS** inclina o bocal (sem tilt).
- **Freio iBB no teclado e luz** (v0.67.1): andando em F, segurar S = `InputManager.ibbMode` manda R com o giro
  subindo sozinho (freia; parada, ré); soltar = F; toque curto = N. `telemetry.ibb` = off / neutral / brake (R ou
  indo para R com a moto andando para a frente > 0,8 m/s) / reverse → luz no HUD e no Y.
- **Compressor** (`params.supercharger.maxBar` 1,05): `telemetry.boostBar` = maxBar × (rpm/rpm máx)² × (0,15 + 0,85 ×
  acelerador), atraso 0,25 s; 0 com o motor parado. Manômetro BOOST no HUD.
- **Modo ECO** (`Speedboat.driveMode`, `params.ecoThrottle` 0,55): o gatilho pleno abre só até 55 % (~90 km/h,
  ~29 L/h); SPORT = potência total (~108 km/h, ~72 L/h).
- **Casco selado** (`params.sealedHull`): o convés é autodrenante — a água sobre a borda/espelho não entra no casco
  (só por furo, ou virada pelas tomadas de ar: `capsizeAirFrac` 0,93). O **sifão** (`bilge.siphonLps`) esvazia o porão
  com o motor rodando, ∝ rpm/rpm máx, sem corrente.
- **Desvirar** (`params.rightable`, `Speedboat.updateRighting`, antes da integração): virada, o piloto nada até ela e,
  ~1,2 s depois de chegar, rola o casco (binário em torno do eixo proa-popa; 4,5 kN·m até 70° do prumo, depois 30 %).
  De pé (`up.y > 0,8`), `capsized = false`, `righted++`, todos sobem pela popa (a ≤ 3 km/h) e o piloto prende o
  cordão. Aproximação: os 6 pontos dão ao casco de cabeça para baixo a mesma estabilidade de pé, por isso o binário é
  calibrado para desvirar em 2–3 s, não pela força de uma pessoa.

## 10f. Barco elétrico com foils AR-E: HV de 400 V, casa de 12 V e foils (v0.80)

Arquivos: `sim/electric.ts` (`ElectricDrive`), `sim/hydrofoil.ts` (forças e computador de voo), `boat.ts` (ramos
`this.hv` e `P.hydrofoil`), `systemsPanel.ts` (`electric`, `foil`), `hud.ts` (`electric`).

**Duas redes elétricas:**
- **HV (400 V nominais):** bateria de 126 kWh (108 células NMC em série: 3,0 V vazia → 4,15 V cheia, ~324–448 V;
  `packR` 0,06 Ω). Isolada por dois contatores. A tensão do barramento DC (`linkV`) é a do capacitor do inversor.
- **Casa de 12 V:** bateria AGM de 100 Ah no mesmo `EngineSystems` dos outros barcos (chave geral BATERIA, luzes,
  bomba de porão, molinete, buzina). Quem a carrega é o **DC-DC** (70 A) — entra como o "alternador" do modelo, com a
  HV ligada (`phase === "on"`), em qualquer rotação. A energia do DC-DC sai da HV (13,8 V × A ÷ 0,92).

**Ligar (chave HV no Y, ou o P):**
1. O **BMS** vive nos 12 V: sem a chave geral, ou com a bateria de 12 V abaixo de `minV12` (10,5 V sob 3 A), ele não
   acorda — a HV não liga (P devolve `lowBattery`; J = jump start nos 12 V). Se os 12 V caírem com a HV ligada, os
   contatores **abrem** (`fault "12v"`).
2. **Pré-carga:** o contator auxiliar com resistor carrega o capacitor (τ 0,3 s); com ≥ 95 % da tensão da bateria e
   pelo menos `prechargeS` (1,2 s) o contator principal fecha (`phase "on"`, "clac" no som). Telemetria: "cranking".
3. **READY** (botão no Y, ou o P de novo/automático): o inversor habilita o motor — "running". Só em N. Sem marcha
   lenta: parado em READY o motor não gira e não empurra (`idleThrustFraction` 0, `idleRpm` 0).

**Potência:** a física calcula o empuxo da hélice como nos outros barcos e, no elétrico, a potência no eixo pela teoria
do disco atuador: `P = T·(Va + vi)/ηprop`, `vi = ½(−Va + √(Va² + 2T/(ρA)))` (A = 0,25 m², duas hélices). Se passar de
`availKw` (140 kW, cai a 30 % abaixo de 6 % de bateria — modo tartaruga — e com o motor acima de 105 °C) o empuxo é
reduzido até caber. Elétrica = eixo ÷ 0,93 + DC-DC + 0,35 kW fixos (bombas/BMS). Corrente da HV = P ÷ tensão. O giro
do motor vem da água que a hélice acelera (Va + 2·vi, passo ~0,45 m; no ar dispara). Motor refrigerado pela água em
volta do pod (`motorC`; fora d'água esquenta).

**Carga:** no posto náutico (F, READY desligado) o carregador de 60 kW alimenta a HV (CC até 80 %, depois cai);
`chargeTimeScale` 20 acelera o tempo de jogo (126 kWh em ~6 min). A descarga é em tempo real.

**Foils (12 V):** os atuadores (28 A, força de 9 kN) baixam/recolhem em ~12 s sem carga; não há trava de velocidade: a carga da água (peso nos foils + ½ρu²·área) os deixa mais lentos e, acima da força, empacados (`foilBlocked "load"`, 56 A, esquentando); ~8 s empacados queimam o atuador (`"jammed"`, até o reparo)
e com 12 V; baixando contra o fundo, param (`"shallow"`). O computador de voo (4 A) só age com READY e foils travados.

**Telemetria:** `hv { soc, kwhLeft, packV, linkV, packA, kw, shaftKw, availKw, limited, phase, hvSwitch, ready, motorC,
packC, shore, charging, fault }` e `foil { deploy, down, moving, blocked, rideH, target, foilborne, flapL, flapR,
flapRear, liftFrac, minDepth, vent, fcs, fcsSw, grounded }`. Para o HUD genérico: `fuelL` = kWh, `fuelFrac` = SOC,
`fuelLph` = kW (a "autonomia" fica em horas), `coolantC` = motor, `lowFuel` = HV < 12 %.

**Critérios** (grupo "hydrofoil elétrico"): 12 V desligada → não liga; pré-carga 1,2 s antes do READY; READY parado
não gira; DC-DC carrega os 12 V; motor desligado por fora tira o READY; foils em 12 s, travados andando, param no fundo
raso; decolagem, altura, arfagem, cruzeiro, potência, energia = potência × tempo, Wh/km voando ≈ metade do casco,
curva inclinada, pouso, a toda, carga assimétrica, 12 V caindo abre os contatores, ritmo de carga no cais.

## 10g. Long-tail tailandês AR-T: turbo diesel com velas e turbo, sem embreagem (v0.81)

- **12 V:** bateria de 100 Ah, chave geral, arranque de diesel (280 A), alternador de 70 A na correia (30 % na lenta),
  registro de combustível; luzes de aviso `annunciators: "diesel"` (VELAS, PARTIDA, ALTERNADOR, ÓLEO, TEMP CAB., COMB.).
- **Velas de aquecimento** (`diesel.glowS` 5 s, `glowA` 60 A): com a chave em ON e o motor parado, `glowT` soma; a luz
  VELAS fica acesa até `glowT ≥ glowNeed` (frio < 40 °C: 5 s; morno < 60 °C: 35 %; quente: 0). O P faz o autoteste pelo
  tempo de pré-aquecimento e só então gira o arranque. Sem pré-aquecimento o diesel frio precisa de +14 voltas
  (morno +5) — pela chave segurada em START pega em ~4 s, soltando fumaça branca; pelo P (4 s de limite) pode falhar.
- **Turbo:** rotação `turboS` segue a energia do escape `(rpm/máx)^1,6 × (0,2 + 0,8·acelerador)`, enchendo em
  `spoolUpS` 1,4 s e esvaziando em 0,8 s, limitada pela wastegate; pressão = 1,8 bar × turboS². A força do motor é
  `naFrac` (50 %) sem pressão e cresce com o turbo (`engineLoad`) — o "turbo lag". Fumaça PRETA = acelerador à frente
  do turbo; BRANCA = motor frio ou partindo. Telemetria `diesel { glow, glowT, glowNeed, turbo, soot, white }`, `boostBar`.
- **Sem embreagem nem ré** (`directDrive`): a marcha é sempre F (a partida não pede N); com o motor ligado a hélice gira
  e empurra (lenta: 5 %). Para parar, o piloto **levanta o eixo** (E) até a hélice sair d'água.
- **Arrefecimento:** água puxada no fim do eixo (`intakePos`): com o eixo levantado o motor esquenta (critério: +25 °C em
  30 s), como num motor de popa fora d'água.

## 11. Telemetria relevante (`BoatTelemetry`)

`engine`, `engines[]`, `keys[]`, `rpm`, `rpms[]`, `startFail`, `stall`, `buzzer`, `starterRpm`, `pullStart`,
`batteryV` (barramento, real), `batteryA`, `batterySoc`, `batteryVs[]`/`batterySocs[]`/`batteryAs[]` (por banco),
`houseV`, `nominalV`, `batterySel`, `busBattery`, `busGen`, `jumper`, `jumpCharge`, `gpu`, `gpuState`, `gpuA`,
`gpuKw`, `extPwr`, `extPwrClosed`, `fuelL`, `fuelValveOpen`, `fuelLineFrac`, `choke`, `coolantC`, `coolants[]`,
`overheatWarn`, `protectMode`, `chargeWarn`, `bilgeL`, `bilgeMode`, `bilgePump`, `bilgeFlowLps`, `bilgeAlarm`,
`windlassA`, `coolingLps`, `extPwrFault`, `keys[]`, `houseV`, `swimmers`, `capsized`, `hullDamage`,
`engineDamage`, `turbine { n1, n2, egt, torque, oilPsi, oilC, oilHot, oilRed, phase, lit, powered,
starter, ignition, starterSw, ignitionSw, master, boostPump, fuelValve, generator, fadec, pooledL, wear, seized,
starterLock }`, `lanyard`, `driveMode` ("normal"/"eco"), `righting`, `boostBar`, `ibb`.

---

## 12. Critérios de teste ligados a estes sistemas (`tests/sim.test.ts`)

Grupos "sistemas", "bateria", "amperímetro", "neutro", "porão", "rápida", "turbina", "airboat", "ekranoplano". Exemplos (v0.58):
- Ekranoplano (v0.70): P parte a frio a 60 % com 3,0 bar; uma LANE = 98 % do empuxo e segue; sem LANE para; uma
  bomba basta; sem bomba a pressão cai e o motor apaga; START sem LANE gira e não pega.
- AR-9 BE zerado: IND 1 motor, BB 2, BE 0, AMBAS iguala e 2, OFF 0; BB zerado em BE: 2.
- Chave: ON apita e não gira; START segurada pega em ~1,2 s; soltar → ON e ligado; OFF para; engatado recusa;
  bateria zerada 8 s não pega; AR-9 só BB → só BB.
- Chave geral OFF com os motores ligados (pistão): seguem. Chave em ON sem bateria: silêncio; ligou a geral: apita.
- AR-10: BUS com GEN → segue; BUS sem GEN → apaga em ~0,4 s; BAT (mestre) off → apaga; FADEC em OFF / BUS sem GPU
  recusam; BUS + GPU parte com a bateria fora; manual: starter não desacopla sozinho e desarma esquecido ligado.
- Registro fechado: AR-6 morre em ~96 s; afogador frio 7 % × 85 %; quente afoga em ~15 s.
- Abandonar: 1º espaço só o passageiro, 2º o piloto (corta-circuito); afastamento ~3,3 m; voltam a bordo em ~5 s;
  pulando a 65 km/h, 6 s depois só a velocidade de nado e a volta em ~3 min; AR-10 virada: o piloto sai e fica na água.
- AR-10: câmbio hidráulico (parada não engata; cortada volta a N); EXT PWR sem MAIN sem efeito; falha do EXT PWR sem GPU.
- Turbina: sequência FADEC, pico de EGT 550–760 °C a 60 % de bateria, marcha lenta em 12–35 s, 24 V mínimo no
  arranque 18–25 V, GPU, partida quente a 43 %, partida manual errada (molhada, cedo, rollback), óleo, molinete −16 A.

Regra do projeto: **nunca afrouxe um critério só para passar**; limitação nova vai para o mapa `KNOWN` e o README da POC.
