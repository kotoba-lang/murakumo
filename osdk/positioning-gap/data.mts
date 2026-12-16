/**
 * Ontology objects: the target positioning the owner set on 2026-12-16, the
 * current state of kusanagi (the engine) and Amu, the gap between them, and
 * the split of Murakumo into kusanagi (engine), murakumo (network) and yamata
 * (router), with its repository plan and the decisions behind it.
 *
 * Every fact carries an evidence reference, an evidence kind, observedAt and an
 * observed | hypothesis status. Effort estimates are hypotheses by definition.
 * No speed claim appears here; speed lives only in published benchmarks
 * (AWAI-18), see osdk/engine-comparison and bench/published/.
 *
 * Read on 2026-12-16 unless a fact says otherwise.
 */
import type {
  Component,
  CurrentStateFact,
  EvidenceKind,
  EvidenceStatus,
  ExecutionTarget,
  GapAssessment,
  GapStatus,
  MigrationStep,
  PositioningData,
  PositioningRequirement,
  Product,
  ReferenceFeature,
  RepoDecision,
  RepoPlanStep,
  TargetPositioning,
} from "./types.mts";
import { GAP_SCORE } from "./gap-score.mts";

export const AS_OF = "2026-12-16T06:40:00Z";
const T = AS_OF;

const MK = "https://github.com/kotoba-lang/murakumo/blob/b03c2d8a";
const AMU = "https://github.com/kotoba-lang/amu/blob/f2ff59a2e";
const AMU_C = (sha: string) => `https://github.com/kotoba-lang/amu/commit/${sha}`;
const OL = "https://github.com/ollama/ollama/blob/v0.40.22";
const EC = `${MK}/docs/engine-comparison.md`;

// ---------------------------------------------------------------- positioning

const SPLIT_DIRECTIVE =
  "owner decision 2026-12-16 (codex:murakumo-kusanagi-split, item 1185, final): split Murakumo into three named parts after 天叢雲剣 / 草薙剣 / 八岐大蛇 — kusanagi = the inference engine, murakumo = the network, yamata = the router";

export const positioning: TargetPositioning[] = [
  {
    positioningId: "kusanagi-2026-12",
    name: "kusanagi: an Ollama-like inference engine in Kotoba, built by Amu selfhost",
    statement:
      "kusanagi is first an inference engine for one machine, close to Ollama in use: pull a model, run it, serve it on a local OpenAI-compatible API, manage the models on disk. Its engine is Kotoba compiled by Amu selfhost, with no Node, TypeScript, C, Python or third-party engine on the engine path. It runs on every hardware backend Amu supports, and as Wasm emitted by Amu in the browser, under WASI and in the Awai OS WebView. Until 2026-12-16 this was called Murakumo the engine (kotoba-lang/murakumo#726); murakumo is now the network and yamata the router.",
    referenceProduct: "Ollama",
    referenceVersion: "v0.40.22 (2026-12-05)",
    ownerDirectiveRef:
      "owner direction 2026-12-16 (codex:murakumo-positioning-gap, item 1175): 'murakumo のポジショニングを改めて整理して, 基本的には 推論 engine, ollama に近い立場で, kotoba, amu selfhost が望ましい, また実行環境が amu 対応 hw に加えて amu 経由からの wasm も対応'; renamed to kusanagi by " +
      SPLIT_DIRECTIVE,
    decidedAt: T,
    fleetPlacement:
      "The fleet is not part of kusanagi. The network (murakumo: murakumo.cloud, api.murakumo.cloud /v1, fleet control plane, node CLI and enrollment, fleet ontology) stays in kotoba-lang/murakumo, network-awai/cloud-murakumo and network-awai/app-murakumo; the router (yamata: fleet router, dan-lan supervisor, backend profiles) moves to network-awai/app-itonami-yamata. Fleet nodes run kusanagi as one backend among others; kusanagi never depends on murakumo or yamata.",
    fleetPlacementStatus: "accepted",
  },
];

// ---------------------------------------------------------------- Ollama (reference product)

const ref = (featureId: string, name: string, behavior: string, docRef: string): ReferenceFeature => ({
  featureId,
  product: "Ollama",
  name,
  behavior,
  docRef,
  observedAt: T,
  status: "observed",
});

export const referenceFeatures: ReferenceFeature[] = [
  ref("ol-cli", "CLI pull / run / serve / ls / ps / rm / stop / create", "One binary: `ollama pull gemma4`, `ollama run gemma4`, `ollama serve`, `ollama ls`, `ollama ps`, `ollama rm`, `ollama stop`, `ollama create -f Modelfile`.", `${OL}/docs/cli.mdx`),
  ref("ol-modelfile", "Modelfile", "Declarative model config: FROM (model, GGUF file or Safetensors dir), PARAMETER, TEMPLATE, SYSTEM, ADAPTER, LICENSE, MESSAGE.", `${OL}/docs/modelfile.mdx`),
  ref("ol-library", "Model library", "Models are pulled by name:tag from the ollama.com library and pushed back with `ollama push`; digests identify layers.", `${OL}/docs/api.md#pull-a-model`),
  ref("ol-api", "Native /api", "/api/generate, /api/chat, /api/embed, /api/tags, /api/show, /api/pull, /api/push, /api/create, /api/copy, /api/delete, /api/ps, /api/version on localhost:11434, streaming NDJSON.", `${OL}/docs/api.md`),
  ref("ol-openai", "OpenAI-compatible /v1", "/v1/chat/completions, /v1/completions, /v1/models, /v1/embeddings and /v1/responses on the same local server.", `${OL}/docs/api/openai-compatibility.mdx`),
  ref("ol-gguf", "GGUF and Safetensors import", "`FROM ./model.gguf` imports a single-file GGUF without re-quantizing; Safetensors directories import too.", `${OL}/docs/import.mdx`),
  ref("ol-offload", "Automatic GPU offload", "The scheduler fits layers to free GPU memory and spills the rest to CPU; `ollama ps` shows the split (for example 100% GPU or 48%/52% CPU/GPU).", `${OL}/docs/faq.mdx#how-can-i-tell-if-my-model-was-loaded-onto-the-gpu`),
  ref("ol-backends", "GPU backends", "NVIDIA CUDA, AMD ROCm, Vulkan (enabled by default on Linux/Windows), Apple Metal; README names llama.cpp as the supported backend.", `${OL}/docs/gpu.mdx; ${OL}/README.md#supported-backends`),
  ref("ol-install", "One-step install, local server", "Installers for macOS, Windows, Linux (curl | sh) and Docker; the server listens on 127.0.0.1:11434 by default.", `${OL}/README.md#download; ${OL}/docs/faq.mdx`),
  ref("ol-release", "Versioned releases", "Tagged GitHub releases with per-platform artifacts (latest v0.40.22, 2026-12-05).", "https://github.com/ollama/ollama/releases/tag/v0.40.22"),
];

// ---------------------------------------------------------------- requirements

const req = (
  requirementId: string,
  area: PositioningRequirement["area"],
  title: string,
  ideal: string,
  acceptanceCriterion: string,
  weight: number,
  critical: boolean,
  referenceFeatureIds: string[] = [],
): PositioningRequirement => ({
  requirementId,
  positioningId: "kusanagi-2026-12",
  area,
  title,
  ideal,
  acceptanceCriterion,
  weight,
  critical,
  referenceFeatureIds,
});

export const requirements: PositioningRequirement[] = [
  // role
  req("r-role-engine", "role", "Engine first", "kusanagi is a single-node inference engine; running a model locally is the first thing it does.", "The README lead and Quick start install the engine and run a model with no external model server and no fleet enrollment.", 3, true, ["ol-install"]),
  req("r-role-fleet-layer", "role", "Fleet is a separate layer", "Fleet routing, control plane, enrollment and economy live outside the engine repository and the engine never imports them.", "kotoba-lang/kusanagi contains no fleet router, control plane or node CLI; murakumo (kotoba-lang/murakumo, network-awai/cloud-murakumo) and yamata (network-awai/app-itonami-yamata) hold them.", 2, false),
  // api
  req("r-api-openai", "api", "OpenAI-compatible /v1 from the engine", "The engine binary itself serves /v1/chat/completions (streaming), /v1/completions, /v1/models and /v1/embeddings on localhost.", "curl localhost:<port>/v1/chat/completions with stream=true against the engine binary returns tokens equal to the engine's greedy oracle.", 3, true, ["ol-openai"]),
  req("r-api-native", "api", "Ollama-style native API", "The engine serves /api/generate, /api/chat, /api/tags, /api/show, /api/ps and /api/pull with NDJSON streaming.", "An Ollama client (for example the ollama Python library) pointed at the engine lists models and completes a chat.", 1, false, ["ol-api"]),
  // model management
  req("r-mm-cli", "model-mgmt", "pull / run / serve / list / ps / rm CLI", "`kusanagi pull`, `run`, `serve`, `list`, `ps`, `rm`, `show`, `stop` manage and run local models.", "Each subcommand exists in the engine CLI and a CI test runs pull -> run -> rm on a small model.", 2, true, ["ol-cli"]),
  req("r-mm-config", "model-mgmt", "Modelfile-like model config", "A declarative Kotoba model file names the weights (by digest), parameters, chat template and system prompt.", "`kusanagi create -f <file>` builds a runnable model from a GGUF and the parameters show in `kusanagi show`.", 1, false, ["ol-modelfile"]),
  req("r-mm-library", "model-mgmt", "Digest-pinned model library", "Models are pulled by name:tag from a library manifest; every blob is sha256-checked before use.", "`kusanagi pull qwen2.5:0.5b` downloads, verifies the digest and refuses a tampered blob.", 2, false, ["ol-library"]),
  req("r-mm-gguf", "model-mgmt", "GGUF weights", "The engine reads GGUF directly, at least Q8_0 and Q4_K_M.", "The engine loads a Q8_0 and a Q4_K_M GGUF and its greedy tokens equal a pinned oracle.", 2, false, ["ol-gguf"]),
  req("r-mm-families", "model-mgmt", "Model families", "The engine runs the families people pull from a library: Qwen, Llama, Gemma, Mistral, plus MoE.", "At least four families pass the oracle gate, one of them MoE.", 1, false),
  req("r-mm-offload", "model-mgmt", "Automatic GPU offload", "The engine measures free GPU memory, puts what fits on the GPU and runs the rest on CPU; `ps` shows the split.", "A model larger than GPU memory runs with a reported CPU/GPU split and the same tokens as the all-GPU run.", 2, false, ["ol-offload"]),
  // language
  req("r-lang-kotoba", "language", "Engine written in Kotoba", "Every engine source file, kernels included, is Kotoba; GPU code is emitted from Kotoba, not hand-written in MSL/GLSL/CUDA.", "The engine path has only .kotoba sources; no hand-written shader text is loaded at run time.", 2, true),
  req("r-lang-no-ext-runtime", "language", "No external runtime on the engine path", "Serving a request touches no Node, TypeScript, C, Python, Hermes or third-party engine (KOTOBA-262).", "Process tree of a serving engine contains only the Amu-built binary; no Splash, llama-server, node or python.", 3, true),
  // toolchain
  req("r-tc-amu-selfhost", "toolchain", "Built by Amu selfhost", "bin/amu (selfhost) builds the engine from source, reproducibly.", "Two clean builds with the pinned bin/amu give the same engine digest.", 3, true),
  req("r-tc-kernels-amu", "toolchain", "GPU kernels from Amu", "Amu emits every GPU kernel (MSL, SPIR-V, WGSL, CUDA) from KIR v2.", "No file under bench/kernels/ is read by the engine; each kernel's bytes come from bin/amu.", 2, false),
  // hw targets
  req("r-hw-metal", "hw-target", "Apple Metal", "macOS arm64 GPU through Metal.", "The engine passes the oracle gate on an owned Apple-silicon Mac.", 2, true, ["ol-backends"]),
  req("r-hw-vulkan", "hw-target", "Vulkan (AMD / Intel / ARM)", "Linux GPU through Vulkan/SPIR-V, including the owned 7735HS and gad nodes.", "The engine passes the oracle gate on 7735HS (RADV) through an Amu-built executor.", 2, false, ["ol-backends"]),
  req("r-hw-cuda", "hw-target", "NVIDIA CUDA", "NVIDIA GPUs through an Amu-emitted kernel route.", "The engine passes the oracle gate on an NVIDIA GPU.", 1, false, ["ol-backends"]),
  req("r-hw-cpu", "hw-target", "CPU (aarch64, x86_64)", "A CPU path on every Amu native target, used alone or as the offload spill.", "The engine passes the oracle gate CPU-only on aarch64-macos and x86_64-linux.", 2, false),
  req("r-hw-android", "hw-target", "Awai OS (Android)", "The engine runs natively on Awai OS (Android 17 Cuttlefish) as an Amu-built Bionic program.", "The engine passes the oracle gate inside the Awai OS VM on gad.", 1, false),
  // wasm targets
  req("r-wasm-browser", "wasm-target", "Browser Wasm + WebGPU", "Amu compiles the engine to wasm32 with WGSL kernels and it runs in a browser.", "A page loads the Amu-built .wasm, runs Qwen2.5-0.5B on WebGPU and matches the oracle tokens.", 2, false),
  req("r-wasm-wasi", "wasm-target", "WASI component", "Amu emits the engine as a WASI component that runs CPU-only under wasmtime.", "wasmtime runs the component and its tokens equal the oracle.", 1, false),
  req("r-wasm-webview", "wasm-target", "Awai OS WebView", "The browser build runs inside the Awai OS WebView 157.", "The browser build passes the oracle gate in WebView 157 inside the Awai OS VM.", 1, false),
  // ops
  req("r-ops-install", "ops", "One-step install, local server", "One installer puts the engine binary on PATH; `kusanagi serve` listens on a loopback port with no cloud account.", "On a clean Mac and a clean Linux box, install + `kusanagi run <model>` works with no other process.", 2, false, ["ol-install"]),
  req("r-ops-bench", "ops", "Speed only as published benchmarks", "Every speed number has reproduction steps, raw data and a sha256 (AWAI-18).", "bench/published/index.json lists every number the README shows.", 1, false),
  req("r-ops-policy", "ops", "Repository policy: zero .sh / .mjs", "The engine repository holds no .sh or .mjs files.", "git ls-files '*.sh' '*.mjs' prints nothing.", 1, false),
  // packaging
  req("r-pkg-release", "packaging", "Versioned, signed releases per target", "Tagged releases ship a signed engine for macOS arm64, Linux x86_64, Android and Wasm.", "A GitHub release exists with one artifact per target and its signature verifies.", 2, false, ["ol-release"]),
  req("r-pkg-engine-artifact", "packaging", "Engine is its own artifact", "The engine binary is packaged apart from any fleet/control-plane CLI.", "The release's engine artifact contains no fleet or control-plane code.", 1, false),
];

// ---------------------------------------------------------------- current state

const fact = (factId: string, subject: string, observedValue: string, evidenceKind: EvidenceKind, evidenceRef: string, status: EvidenceStatus = "observed"): CurrentStateFact => ({
  factId,
  subject,
  observedValue,
  status,
  evidenceKind,
  evidenceRef,
  observedAt: T,
});

export const facts: CurrentStateFact[] = [
  fact("f-readme-lead", "README lead", "Opens with 'The Kotoba inference engine ... compiled by Amu selfhost ... runs on the Mac's GPU through Metal', then a Quick start that joins the network with 'a model server you already run' (murakumo node init / doctor --local-url :11434).", "repo-history", `${MK}/README.md`),
  fact("f-live-path", "What serves traffic today", "Orca gateway -> yamata fleet router on dan-lan -> Splash 1.7.8 on Mac mini M4 nodes; the Kotoba engine serves none of it.", "live-probe", `${EC}#current-state`),
  fact("f-engine-serve-v1", "Engine /v1", "The Amu-built engine binary (kusanagi-serve) serves /v1/chat/completions (SSE streaming), /v1/completions, /v1/models and /health on 127.0.0.1 with its own Kotoba tokenizer and Qwen3.5 chat template; on 7 prompts streamed and not streamed its tokens equal the engine's greedy oracle and its prompt ids equal llama.cpp's. Greedy only, context 512, one request at a time, no /v1/embeddings.", "live-probe", `${MK}/docs/engine-serve.md ; bench/results/2026-12-16-e4-serve/README.md`),
  fact("f-engine-serve-process", "Engine serving process", "The serving process is the Amu-built Mach-O alone: no child processes, and otool -L lists only /usr/lib/libSystem.B.dylib; sockets and Metal are reached through dlsym (amu ADR 0405).", "live-probe", `${MK}/bench/results/2026-12-16-e4-serve/raw/results.json (processTree)`),
  fact("f-engine-src", "Engine sources", "engine/src/murakumo/engine/ is 17 .kotoba files (base, metal, profile, ucd, kernels/{attn,head,norm,quant,dflash,deltanet}, model/qwen35, srv/{buf,json,tok,chat,serve}); kernels on the path are hand-written MSL until E7.", "repo-history", `${MK}/engine/src/murakumo/engine/ ; ${MK}/docs/engine-plan.md (E7)`),
  fact("f-engine-gguf", "Engine weights", "The engine reads GGUF Q8_0 (Qwen2.5-0.5B) and Q4_K_M (Qwen3.5-4B) and its greedy tokens equal a pinned oracle.", "repo-history", `${MK}/README.md#benchmarks ; bench/published/index.json`),
  fact("f-engine-families", "Engine model families", "Two model files on the path: Qwen2.5 (dense) and Qwen3.5 (gated DeltaNet); no Llama, Gemma, Mistral or MoE yet (E6 open).", "repo-history", `${MK}/engine/src/murakumo/engine/model/ ; docs/engine-plan.md (E6)`),
  fact("f-engine-metal-only", "Engine backends", "Metal only; no CPU, Vulkan, CUDA or Wasm path in engine/.", "repo-history", `${MK}/engine/src/murakumo/engine/metal.kotoba`),
  fact("f-engine-built-by-amu", "Engine toolchain", "The engine is a Kotoba program compiled by Amu selfhost (bin/amu); benchmark records pin the compiler build.", "repo-history", `${MK}/README.md ; bench/results/2026-11-15-e2-decode/README.md`),
  fact("f-engine-oracle-gate", "Engine correctness gate", "Every build passes a gate with must-fail mutants and digest / wrong-model refusals; the GGUF is digest-checked before load.", "repo-history", `${MK}/README.md#benchmarks ; docs/engine-plan.md (E1)`),
  fact("f-no-model-cli", "Model CLI", "The installed `murakumo` CLI is the cljk node/control-plane CLI (node init, doctor, join); there is no pull/run/serve/list/ps/rm for local models.", "repo-history", `${MK}/README.md#quick-start ; src/murakumo/`),
  fact("f-no-native-api", "Native /api", "No component serves /api/generate or /api/chat; the fleet router only probes backends' /api/tags as a health path.", "repo-history", `${MK}/tools/fleet-router/router.mts`),
  fact("f-infer-registry", "Model registry", "infer.edn is a distributed-inference registry (shard plans, head/worker memory policy) for the fleet, not a per-user model config or library.", "repo-history", `${MK}/infer.edn ; README.md`),
  fact("f-no-offload", "GPU/CPU split", "The engine puts the whole model on the Metal GPU; there is no memory probe, CPU spill or split report.", "repo-history", `${MK}/engine/src/murakumo/engine/metal.kotoba`, "hypothesis"),
  fact("f-fleet-in-repo", "Fleet code in the engine repo", "kotoba-lang/murakumo holds 228 src/ files of cljk control plane (fleet, cloud, enroll, economy, artifact, kekkai), hermes/ profiles, and macos-client/ (Swift + .mjs + Python mlx-engine.py).", "repo-history", `${MK}/src/murakumo/ ; ${MK}/hermes/ ; ${MK}/macos-client/`),
  fact("f-cloud-has-gateway", "cloud-murakumo", "network-awai/cloud-murakumo already runs the public fleet gateway (packages/api fleet_gateway_origin.js, api.murakumo.cloud).", "repo-history", `network-awai/cloud-murakumo#374 ; ${EC}#implementation-variants`),
  fact("f-yamata-live", "Fleet router as its own app", "The fleet router, Kekkai gate, 7735HS node profile, dan-lan supervisor, telemetry bridge and Orca gateway are the Itonami app network-awai/app-itonami-yamata (history from tools/fleet-router; tools/fleet-router is a pointer here). dan-lan runs the yamata main build (5029b40): deployed.mts verify 7/7 and orca-gateway install.mts verify 5/5 match by sha256; after a restart with a rollback copy (backups-pre-yamata-20261216) the router listens on 18230, 8/8 qwen4 lanes are ready and a request through :18236 is served. Tests run on the Awai VM CI plane (gad, status awai-vm/yamata), not GitHub Actions.", "live-probe", "https://github.com/network-awai/app-itonami-yamata/pull/1 ; https://github.com/network-awai/awai-os/pull/1190"),
  fact("f-sh-mjs", "Repository policy", "81 tracked .sh / .mjs files in kotoba-lang/murakumo (scripts/, test/, macos-client/, release/).", "repo-history", "git ls-files '*.sh' '*.mjs' | wc -l at b03c2d8a"),
  fact("f-no-release", "Releases", "kotoba-lang/murakumo has no GitHub release; install.sh installs the node CLI from murakumo.cloud.", "repo-history", `${EC}#rows`),
  fact("f-published-bench", "Benchmarks", "Every README speed number links a bench/published record with raw-data sha256 (AWAI-18).", "repo-history", `${MK}/bench/published/index.json`),
  fact("f-cloud-consumes-murakumo", "cloud-murakumo consumes the control plane", "network-awai/cloud-murakumo deps.edn and packages/api/deps.edn depend on io.github.kotoba-lang/murakumo by :local/root ../../kotoba-lang/murakumo (its :mirror alias overrides the same coordinate), and its node-CLI release runbook and murakumo.cloud install.sh install the node CLI from kotoba-lang/murakumo.", "repo-history", "network-awai/cloud-murakumo:deps.edn ; packages/api/deps.edn ; docs/runbook-node-cli-economy-release.md (main, read 2026-12-16)"),
  fact("f-engine-small", "Engine size", "engine/ is 11 .kotoba files (168 KB, 11 commits); bench/ is 2,028 files (35 MB: results, published records, kernels, oracle); the control plane is src/ + test/ + kotoba/ (608 files, 6 MB).", "repo-history", "du / git log -- engine at 6da6f5ae"),
  fact("f-splash-dependency", "Splash", "The serving path depends on Splash (Inco AI, Apache-2.0), a third-party engine, on every M4 node.", "live-probe", `${EC}#rows`),
  // Amu
  fact("f-amu-native-hosts", "Amu native hosts", "bin/amu is a self-rebuilt native macOS ARM64 executable; bin/x86_64-linux/amu is the Linux x86_64 entry (loaderless static ELF64); omitted --target means the host target (ADR 0396).", "repo-history", `${AMU}/README.md ; ${AMU}/native-product.json`),
  fact("f-amu-aarch64-linux", "Amu aarch64-linux", "aarch64-linux-static stays on the nbb route, labelled bootstrap (ADR 0367 option D, proposed).", "repo-history", `${AMU}/docs/adr/0367-seed-targets-linux-and-aiueos.md`),
  fact("f-amu-metal", "Amu Metal route", "ADR 0405: an Amu-built Mach-O reaches Metal through dyld (profile amu-program-metal); first slice implemented, one kernel on one host.", "repo-history", `${AMU}/docs/adr/0405-macos-programs-reach-metal-through-dyld.md`),
  fact("f-amu-spirv", "Amu SPIR-V kernels", "KIR v2 emits the decode kernels as SPIR-V from Amu selfhost; 105 modules pass spirv-val and the Kotoba checker, byte-identical to glslang on RADV and ANV (historical runs).", "repo-history", `${AMU}/docs/adr/0372-gpu-kernels-compile-through-amu-selfhost.md ; 0374`),
  fact("f-amu-vulkan-exec", "Amu Vulkan executor", "No current route executes a GPU artifact on Linux: main refuses --format platform-linked (#1510); ADR 0375 route B (Kotoba loader + native driver) has only slice 1 implemented.", "repo-history", `${AMU}/docs/adr/0374-where-gpu-execution-lives-after-the-platform-linked-refusal.md ; 0375-gpu-execution-goes-through-amu-selfhost.md`),
  fact("f-amu-cuda", "Amu CUDA", "cuda-v1 kernel text is emitted by the accelerator pipeline on the hosted nbb route (ADR 0355); no selfhost CUDA emission and no executor.", "repo-history", `${AMU}/docs/adr/0355-gpu-vendor-target-dispatch.md ; 0372`),
  fact("f-amu-wgsl", "Amu WGSL", "ADR 0379 (proposed): WGSL translated from the verified SPIR-V in Kotoba; slice 1 (dot_rows) implemented.", "repo-history", `${AMU}/docs/adr/0379-wgsl-comes-from-the-verified-spirv-modules.md`),
  fact("f-amu-wasm", "Amu Wasm", "The full product (seed/FULL-MANIFEST) includes browser Wasm/JS ESM; WASI component providers (clock, log, http, storage, llm) are qualified under wasmtime (ADR 0036, 0094, 0269).", "repo-history", `${AMU}/README.md ; ${AMU}/docs/adr/0036-component-model-first-wasi-capabilities.md`),
  fact("f-amu-android", "Amu Android", "ELF64 ET_DYN / PIC / PLT / GOT emitter and verifier for the Android Bionic linker64, then a live multi-module Bionic link (KOTOBA-1045, KOTOBA-1047); not a qualified public target yet.", "repo-history", `${AMU_C("3c429a746")} ; ${AMU_C("07d040a65")}`),
  fact("f-amu-rocm", "Amu ROCm/HIP", "No ROCm or HIP route; AMD GPUs go through SPIR-V/Vulkan or WGSL (ADR 0355 table).", "repo-history", `${AMU}/docs/adr/0355-gpu-vendor-target-dispatch.md`),
];

// ---------------------------------------------------------------- gap assessments

const gap = (requirementId: string, status: GapStatus, factIds: string[], blockingStepIds: string[], note: string, evidenceStatus: EvidenceStatus = "observed"): GapAssessment => ({
  assessmentId: `gap:${requirementId}`,
  requirementId,
  status,
  gapScore: GAP_SCORE[status],
  evidenceStatus,
  factIds,
  blockingStepIds,
  note,
});

export const assessments: GapAssessment[] = [
  gap("r-role-engine", "conflicting", ["f-readme-lead", "f-live-path", "f-engine-serve-v1"], ["s-cli", "s-readme"], "The engine binary now serves /v1 itself, but the README's Quick start still enrolls a node in front of another model server, and live traffic is served by Splash."),
  gap("r-role-fleet-layer", "conflicting", ["f-fleet-in-repo", "f-cloud-has-gateway", "f-cloud-consumes-murakumo", "f-yamata-live"], ["s-move-router", "s-split-kusanagi"], "The fleet router has left for yamata; the cljk control plane stays in kotoba-lang/murakumo (the network), and the engine leaves for kotoba-lang/kusanagi instead."),
  gap("r-api-openai", "partial", ["f-engine-serve-v1", "f-engine-serve-process"], ["s-embeddings"], "The acceptance holds: a streamed /v1/chat/completions from the engine binary equals the greedy oracle. /v1/embeddings is missing; sampling fields are accepted and not applied; context is 512."),
  gap("r-api-native", "missing", ["f-no-native-api"], ["s-native-api"], "Ollama clients work against the fleet only because the backends are Ollama/llama-server."),
  gap("r-mm-cli", "missing", ["f-no-model-cli"], ["s-cli"], "The current CLI manages a node, not models."),
  gap("r-mm-config", "partial", ["f-infer-registry"], ["s-model-store"], "infer.edn and engine/profile.kotoba describe models, but for shard plans and kernel profiles, not as a user model file.", "hypothesis"),
  gap("r-mm-library", "partial", ["f-engine-oracle-gate", "f-infer-registry"], ["s-model-store"], "Digest checks exist before load; there is no pull by name:tag or library manifest."),
  gap("r-mm-gguf", "met", ["f-engine-gguf"], [], "Q8_0 and Q4_K_M GGUF load and match the oracle."),
  gap("r-mm-families", "partial", ["f-engine-families"], ["s-families"], "Two families (Qwen2.5, Qwen3.5); no MoE."),
  gap("r-mm-offload", "missing", ["f-no-offload", "f-engine-metal-only"], ["s-cpu", "s-offload"], "Needs a CPU path first.", "hypothesis"),
  gap("r-lang-kotoba", "partial", ["f-engine-src"], ["s-kernels-amu"], "Host code is Kotoba; kernels are hand-written MSL text."),
  gap("r-lang-no-ext-runtime", "conflicting", ["f-live-path", "f-splash-dependency", "f-fleet-in-repo", "f-engine-serve-process"], ["s-move-router", "s-retire-external"], "The engine itself has none, and serves /v1 as one Amu-built process, but Murakumo as shipped serves through Node + Splash, and the repo carries Hermes profiles and a Python MLX engine."),
  gap("r-tc-amu-selfhost", "met", ["f-engine-built-by-amu"], [], "Reproducible-digest check across two clean builds is not yet a CI job; listed under s-release."),
  gap("r-tc-kernels-amu", "partial", ["f-engine-src", "f-amu-spirv", "f-amu-metal"], ["amu-msl-kir2", "s-kernels-amu"], "Amu emits SPIR-V for the kernel set; MSL from KIR v2 for the engine's kernels is not there."),
  gap("r-hw-metal", "met", ["f-engine-gguf", "f-amu-metal"], [], "Token-exact on an owned M1 Max."),
  gap("r-hw-vulkan", "missing", ["f-engine-metal-only", "f-amu-spirv", "f-amu-vulkan-exec"], ["amu-vulkan-exec", "s-vulkan"], "Blocked by Amu: kernels exist, no executor route main can build."),
  gap("r-hw-cuda", "missing", ["f-engine-metal-only", "f-amu-cuda"], ["amu-cuda", "s-cuda"], "Blocked by Amu: CUDA text only on the hosted route."),
  gap("r-hw-cpu", "missing", ["f-engine-metal-only", "f-amu-native-hosts"], ["s-cpu"], "Amu ships aarch64-macos and x86_64-linux; the engine has no CPU kernels."),
  gap("r-hw-android", "missing", ["f-engine-metal-only", "f-amu-android"], ["amu-android", "s-android"], "Blocked by Amu: Bionic linking is in progress, not a qualified target."),
  gap("r-wasm-browser", "missing", ["f-engine-metal-only", "f-amu-wasm", "f-amu-wgsl"], ["amu-wgsl", "s-wasm-browser"], "Amu emits browser Wasm; WGSL covers one kernel."),
  gap("r-wasm-wasi", "missing", ["f-engine-metal-only", "f-amu-wasm"], ["s-wasm-wasi"], "Amu WASI components exist; the engine needs its CPU path first."),
  gap("r-wasm-webview", "missing", ["f-engine-metal-only"], ["s-webview"], "Follows the browser build."),
  gap("r-ops-install", "conflicting", ["f-readme-lead", "f-no-release"], ["s-cli", "s-readme", "s-release"], "install.sh installs a node CLI that needs a model server on :11434 and fleet enrollment."),
  gap("r-ops-bench", "met", ["f-published-bench"], [], "AWAI-18 holds for every README number."),
  gap("r-ops-policy", "conflicting", ["f-sh-mjs"], ["s-split-kusanagi", "s-retire-external"], "81 .sh/.mjs files in kotoba-lang/murakumo, most in the control plane, which stays there; kotoba-lang/kusanagi must start with none (bench/kernels/*/run.sh go with the hand kernels at E7)."),
  gap("r-pkg-release", "missing", ["f-no-release"], ["s-release"], "No release of any kind."),
  gap("r-pkg-engine-artifact", "missing", ["f-no-release", "f-fleet-in-repo"], ["s-split-kusanagi", "s-release"], "Nothing packages the engine on its own today."),
];

// ---------------------------------------------------------------- execution targets

const tgt = (x: Omit<ExecutionTarget, "status" | "observedAt"> & { status?: EvidenceStatus }): ExecutionTarget => ({
  status: "observed",
  observedAt: T,
  ...x,
});

export const targets: ExecutionTarget[] = [
  tgt({ targetId: "t-metal-macos-arm64", kind: "hw", name: "Apple silicon GPU (Metal)", isa: "aarch64-macos", gpuApi: "Metal", amuSupport: "partial", amuEvidenceRef: "f-amu-metal (ADR 0405 first slice)", engineSupport: "experimental", engineEvidenceRef: "f-engine-serve-v1 (token-exact, served on loopback /v1)", ownedDeviceVerification: "verified", ownedDevice: "MacBook Pro M1 Max 32 GB (bench records 2026-11-15..17)", ollamaSupport: "yes", requirementId: "r-hw-metal" }),
  tgt({ targetId: "t-metal-m4-fleet", kind: "hw", name: "Mac mini M4 fleet nodes (Metal)", isa: "aarch64-macos", gpuApi: "Metal", amuSupport: "partial", amuEvidenceRef: "f-amu-metal", engineSupport: "none", engineEvidenceRef: "f-live-path (nodes run Splash, not the engine)", ownedDeviceVerification: "not-verified", ownedDevice: "8 Mac mini M4 16 GB (dan-lan fleet)", ollamaSupport: "yes", requirementId: "r-hw-metal" }),
  tgt({ targetId: "t-cpu-aarch64-macos", kind: "hw", name: "CPU aarch64 macOS", isa: "aarch64-macos", gpuApi: "none", amuSupport: "shipped", amuEvidenceRef: "f-amu-native-hosts (bin/amu)", engineSupport: "none", engineEvidenceRef: "f-engine-metal-only", ownedDeviceVerification: "not-verified", ownedDevice: "21mbp / Mac mini M4", ollamaSupport: "yes", requirementId: "r-hw-cpu" }),
  tgt({ targetId: "t-cpu-x86_64-linux", kind: "hw", name: "CPU x86_64 Linux", isa: "x86_64-linux", gpuApi: "none", amuSupport: "shipped", amuEvidenceRef: "f-amu-native-hosts (bin/x86_64-linux/amu, loaderless static ELF64)", engineSupport: "none", engineEvidenceRef: "f-engine-metal-only", ownedDeviceVerification: "not-verified", ownedDevice: "gad (bare-metal KVM), AMD 7735HS", ollamaSupport: "yes", requirementId: "r-hw-cpu" }),
  tgt({ targetId: "t-cpu-aarch64-linux", kind: "hw", name: "CPU aarch64 Linux", isa: "aarch64-linux", gpuApi: "none", amuSupport: "partial", amuEvidenceRef: "f-amu-aarch64-linux (nbb bootstrap route, ADR 0367)", engineSupport: "none", engineEvidenceRef: "f-engine-metal-only", ownedDeviceVerification: "no-owned-device", ownedDevice: "none inventoried", ollamaSupport: "yes", requirementId: "r-hw-cpu" }),
  tgt({ targetId: "t-vulkan-linux", kind: "hw", name: "Vulkan on Linux (AMD RADV / Intel ANV)", isa: "x86_64-linux", gpuApi: "Vulkan / SPIR-V", amuSupport: "partial", amuEvidenceRef: "f-amu-spirv (kernels) + f-amu-vulkan-exec (no executor)", engineSupport: "none", engineEvidenceRef: "f-engine-metal-only", ownedDeviceVerification: "historical", ownedDevice: "AMD 7735HS, gad (RADV/ANV runs before amu#1510)", ollamaSupport: "yes", requirementId: "r-hw-vulkan" }),
  tgt({ targetId: "t-cuda", kind: "hw", name: "NVIDIA CUDA", isa: "x86_64-linux", gpuApi: "CUDA", amuSupport: "proposed", amuEvidenceRef: "f-amu-cuda (hosted nbb text emitter only)", engineSupport: "none", engineEvidenceRef: "f-engine-metal-only", ownedDeviceVerification: "no-owned-device", ownedDevice: "none owned (rented Modal / RunPod only)", ollamaSupport: "yes", requirementId: "r-hw-cuda" }),
  tgt({ targetId: "t-rocm", kind: "hw", name: "AMD ROCm / HIP", isa: "x86_64-linux", gpuApi: "ROCm", amuSupport: "none", amuEvidenceRef: "f-amu-rocm (AMD goes through Vulkan/WGSL)", engineSupport: "none", engineEvidenceRef: "f-engine-metal-only", ownedDeviceVerification: "no-owned-device", ownedDevice: "n/a (covered by Vulkan row)", ollamaSupport: "yes", requirementId: "r-hw-vulkan" }),
  tgt({ targetId: "t-android-awai", kind: "hw", name: "Awai OS (Android 17 Cuttlefish, Bionic)", isa: "x86_64-android / aarch64-android", gpuApi: "Vulkan (virtio-gpu)", amuSupport: "partial", amuEvidenceRef: "f-amu-android (ET_DYN/PLT/GOT for linker64, in progress)", engineSupport: "none", engineEvidenceRef: "f-engine-metal-only", ownedDeviceVerification: "not-verified", ownedDevice: "Awai OS VM on gad", ollamaSupport: "no", requirementId: "r-hw-android" }),
  tgt({ targetId: "t-wasm-browser", kind: "wasm", name: "Browser wasm32 + WebGPU", isa: "wasm32", gpuApi: "WebGPU / WGSL", amuSupport: "partial", amuEvidenceRef: "f-amu-wasm (browser Wasm/JS ESM) + f-amu-wgsl (1 kernel)", engineSupport: "none", engineEvidenceRef: "f-engine-metal-only", ownedDeviceVerification: "not-verified", ownedDevice: "any owned browser", ollamaSupport: "no", requirementId: "r-wasm-browser" }),
  tgt({ targetId: "t-wasm-wasi", kind: "wasm", name: "WASI component (wasmtime, CPU)", isa: "wasm32-wasi", gpuApi: "none", amuSupport: "partial", amuEvidenceRef: "f-amu-wasm (component providers under wasmtime)", engineSupport: "none", engineEvidenceRef: "f-engine-metal-only", ownedDeviceVerification: "not-verified", ownedDevice: "gad / 21mbp wasmtime", ollamaSupport: "no", requirementId: "r-wasm-wasi" }),
  tgt({ targetId: "t-wasm-webview", kind: "wasm", name: "Awai OS WebView 157", isa: "wasm32", gpuApi: "WebGPU / WGSL", amuSupport: "partial", amuEvidenceRef: "f-amu-wasm + f-amu-wgsl", engineSupport: "none", engineEvidenceRef: "f-engine-metal-only", ownedDeviceVerification: "not-verified", ownedDevice: "Awai OS VM on gad, live viewer :18497", ollamaSupport: "no", requirementId: "r-wasm-webview" }),
];

// ---------------------------------------------------------------- components

const MKP = "kotoba-lang/murakumo";
const KUS = "kotoba-lang/kusanagi";
const YAM = "network-awai/app-itonami-yamata";

export const components: Component[] = [
  // kusanagi: the engine
  { componentId: "c-kotoba-engine", productId: "kusanagi", name: "Kotoba Metal engine", repoPath: `${MKP}:engine/`, languageRuntime: "Kotoba (Amu selfhost)", disposition: "move", destination: `${KUS}:engine/ (with history)`, reason: "It is the engine the positioning is about; kusanagi is its name now.", migrationStepId: "s-split-kusanagi" },
  { componentId: "c-bench", productId: "kusanagi", name: "Engine benchmarks, published records and oracle", repoPath: `${MKP}:bench/ (results/, published/, oracle/, summarize.py, poster.py)`, languageRuntime: "records + Python tools", disposition: "move", destination: `${KUS}:bench/ (with history)`, reason: "Every number is a measurement of the engine (AWAI-18 records); the README poster is drawn from them.", migrationStepId: "s-split-kusanagi" },
  { componentId: "c-hand-msl", productId: "kusanagi", name: "Hand-written MSL kernels", repoPath: `${MKP}:bench/kernels/`, languageRuntime: "MSL text + .sh gates", disposition: "retire", destination: `moves to ${KUS}:bench/kernels/ with bench/, then replaced by Amu KIR v2 emission (E7)`, reason: "The engine path must be Kotoba-only; until E7 the engine build still reads them, so they move with the engine.", migrationStepId: "s-kernels-amu" },
  { componentId: "c-engine-docs", productId: "kusanagi", name: "Engine docs", repoPath: `${MKP}:docs/{engine-plan,engine-profiles,inference-roadmap,benchmarks,media-generation-roadmap}.md, docs/assets/header-{light,dark}.svg`, languageRuntime: "Markdown + SVG", disposition: "move", destination: `${KUS}:docs/ (same paths, with history)`, reason: "They plan and measure the engine; paths are kept so links resolve after one repo swap.", migrationStepId: "s-split-kusanagi" },
  { componentId: "c-osdk-ontologies", productId: "kusanagi", name: "Engine comparison and positioning ontologies (with this split)", repoPath: `${MKP}:osdk/ + docs/{positioning-gap,engine-comparison}.{md,json}`, languageRuntime: "TypeScript (@osdk/maker) + Kotoba OaC", disposition: "move", destination: `${KUS}:osdk/ (with history)`, reason: "They describe the engine and its gap; murakumo keeps a pointer to the split tables.", migrationStepId: "s-split-kusanagi" },
  { componentId: "c-macos-client", productId: "kusanagi", name: "macOS menu-bar client and MLX engine", repoPath: `${MKP}:macos-client/`, languageRuntime: "Swift + .mjs + Python (mlx-engine.py)", disposition: "retire", destination: "none (the kusanagi CLI replaces it); stays in kotoba-lang/murakumo until retired", reason: "Python/MLX is an external runtime; .mjs violates repository policy; not moved into kusanagi so the new repo starts clean.", migrationStepId: "s-retire-external" },
  // murakumo: the network
  { componentId: "c-cljk-control-plane", productId: "murakumo", name: "cljk control plane and node CLI", repoPath: `${MKP}:src/murakumo/ (+ test/)`, languageRuntime: "cljk (kbb)", disposition: "keep", destination: `${MKP} (murakumo's node CLI and network library)`, reason: "Decision d-control-plane-home: cloud-murakumo consumes it as a library by :local/root and install.sh ships it from this repo, so it stays; separation from the engine comes from the engine leaving.", migrationStepId: "s-move-control-plane" },
  { componentId: "c-decision-oracles", productId: "murakumo", name: "Kotoba decision-core oracles", repoPath: `${MKP}:kotoba/*_core.kotoba`, languageRuntime: "Kotoba", disposition: "keep", destination: `${MKP} (with the control plane they check)`, reason: "They are oracles for fleet decisions, not for the engine.", migrationStepId: "s-move-control-plane" },
  { componentId: "c-infer-edn", productId: "murakumo", name: "infer.edn distributed registry", repoPath: `${MKP}:infer.edn`, languageRuntime: "EDN", disposition: "keep", destination: `${MKP}; kusanagi gets its own Kotoba model file (s-model-store)`, reason: "Shard plans are fleet data.", migrationStepId: "s-move-control-plane" },
  { componentId: "c-adrs", productId: "murakumo", name: "ADRs", repoPath: `${MKP}:docs/adr/ (297 files)`, languageRuntime: "Markdown", disposition: "keep", destination: `${MKP}:docs/adr/, keyed repo:path, never renumbered; kusanagi starts ${KUS}:docs/adr/`, reason: "Every ADR there records a control-plane, fleet or economy decision (decision d-adr-keys).", migrationStepId: "s-move-control-plane" },
  { componentId: "c-network-docs", productId: "murakumo", name: "Fleet and network docs", repoPath: `${MKP}:docs/ (fleet-*, node-*, cell-*, lease-*, capacity-plan, ...)`, languageRuntime: "Markdown", disposition: "keep", destination: MKP, reason: "They describe the network, its nodes and its jobs.", migrationStepId: "s-move-control-plane" },
  { componentId: "c-economy-devnet", productId: "murakumo", name: "Economy devnet and witness canary slashing", repoPath: `${MKP}:tools/economy-devnet/`, languageRuntime: "TypeScript .mts on Node", disposition: "keep", destination: MKP, reason: "Network economy (AWAI-4481); not on the engine path.", migrationStepId: "s-move-control-plane" },
  { componentId: "c-gpu-ops-tools", productId: "murakumo", name: "Cloud GPU and fleet ops tools", repoPath: `${MKP}:tools/{modal-*,runpod-serverless-bench,hyperstack-bench,hwmetrics-report,infer-prewarm,qa,claude-murakumo}/`, languageRuntime: "mixed", disposition: "keep", destination: MKP, reason: "Rented-GPU and fleet operations; not engine code. Revisit one by one under r-ops-policy.", migrationStepId: "s-retire-external" },
  { componentId: "c-hermes", productId: "murakumo", name: "Hermes bot profiles", repoPath: `${MKP}:hermes/`, languageRuntime: "Hermes profiles", disposition: "retire", destination: "none", reason: "Owner decision: never depend on, fork or track Hermes (KOTOBA-262).", migrationStepId: "s-retire-external" },
  { componentId: "c-cloud-murakumo-packages", productId: "murakumo", name: "cloud-murakumo packages (api, installer, site)", repoPath: "network-awai/cloud-murakumo:packages/", languageRuntime: "JS/TS/cljk", disposition: "keep", destination: "network-awai/cloud-murakumo", reason: "murakumo.cloud and the public api.murakumo.cloud /v1 front door.", migrationStepId: "s-move-router" },
  { componentId: "c-cloud-fleet-ontology", productId: "murakumo", name: "Fleet ontology (MurakumoFleetNode)", repoPath: "network-awai/cloud-murakumo:osdk/ontology.mts", languageRuntime: "TypeScript (@osdk/maker)", disposition: "keep", destination: "network-awai/cloud-murakumo (canonical)", reason: "Fleet node identity is canonical there; app-murakumo binds to it by nodeId.", migrationStepId: "s-move-router" },
  { componentId: "c-cloud-api", productId: "murakumo", name: "cloud-murakumo-api Worker", repoPath: "network-awai/cloud-murakumo-api:/", languageRuntime: "ClojureScript -> JS Worker", disposition: "keep", destination: "network-awai/cloud-murakumo-api", reason: "Public API layer; stays where it is.", migrationStepId: "s-move-router" },
  { componentId: "c-app-osdk", productId: "murakumo", name: "app-murakumo cluster-ops ontology", repoPath: "network-awai/app-murakumo:osdk/", languageRuntime: "TypeScript (@osdk/maker) + Kotoba OaC", disposition: "keep", destination: "network-awai/app-murakumo", reason: "Fleet operations ontology of the network.", migrationStepId: "s-move-router" },
  { componentId: "c-readme", productId: "murakumo", name: "README positioning", repoPath: `${MKP}:README.md`, languageRuntime: "Markdown", disposition: "keep", destination: `${MKP} (rewritten network-first, pointing at kusanagi); ${KUS}:README.md is engine-first`, reason: "murakumo stays the network's name; the engine README moves to kusanagi.", migrationStepId: "s-readme" },
  // yamata: the router
  { componentId: "c-orca-gateway", productId: "yamata", name: "Orca gateway murakumo-qwen4-mcp", repoPath: "network-awai/app-itonami-yamata:orca-gateway/ (was network-awai/cloud-murakumo:packages/api/tools/orca-local-gateway/, cloud-murakumo#375, #378)", languageRuntime: "TypeScript .mts on Node 24", disposition: "move", destination: "network-awai/app-itonami-yamata (client adapter of the router)", reason: "Its primary path is the router's private origin contract (ssh forward to :18230, origin token by path, /health); api.murakumo.cloud is only its failover URL, so it changes with the router. Moved with unchanged bytes; the live :18236 gateway was not restarted and install.mts verify matches 5/5.", migrationStepId: "s-move-router" },
  { componentId: "c-llamacpp-ollama-backends", productId: "yamata", name: "llama-server / Ollama backend profiles", repoPath: "network-awai/app-itonami-yamata:node-7735hs.mts (was kotoba-lang/murakumo:tools/fleet-router/node-7735hs.mts)", languageRuntime: "TypeScript", disposition: "move", destination: "network-awai/app-itonami-yamata", reason: "Backends of the fleet, not of the engine.", migrationStepId: "s-move-router" },
  { componentId: "c-splash", productId: "yamata", name: "Splash dependency", repoPath: "dan-lan fleet nodes: /opt/homebrew/Cellar/splash", languageRuntime: "third-party engine (Apache-2.0)", disposition: "move", destination: "network-awai/app-itonami-yamata backend list (an external backend by role, outside the engine)", reason: "A third-party engine cannot be on kusanagi's engine path (KOTOBA-262); the fleet may keep it as a backend until kusanagi is benchmarked on M4.", migrationStepId: "s-move-router" },
  { componentId: "c-dan-supervisor", productId: "yamata", name: "dan-lan fleet supervisor and deployed-file manifest", repoPath: "network-awai/app-itonami-yamata:dan-fleet-supervisor.mts, deployed.mts (was kotoba-lang/murakumo:tools/fleet-router/, #727)", languageRuntime: "TypeScript .mts on Node", disposition: "move", destination: "network-awai/app-itonami-yamata (with the router)", reason: "It imports router-service.mts, so it moved with the router; dan-lan was redeployed from yamata main and deployed.mts verify matches 7/7. CI runs on the Awai VM plane (awai-vm/yamata), so no billing-blocked job is involved.", migrationStepId: "s-move-router" },
  { componentId: "c-ts-router", productId: "yamata", name: "TypeScript fleet router (yamata)", repoPath: "network-awai/app-itonami-yamata:/ (was kotoba-lang/murakumo:tools/fleet-router/)", languageRuntime: "TypeScript .mts on Node", disposition: "move", destination: "network-awai/app-itonami-yamata (Itonami app, owner decision 2026-12-16)", reason: "Fleet routing is a layer above the engine; it serves live traffic, so it moved rather than retired. yamata is engine-neutral and knows backends by role.", migrationStepId: "s-move-router" },
];

// ---------------------------------------------------------------- migration steps

let ord = 0;
const step = (stepId: string, title: string, repo: string, dependsOn: string[], effortDays: number, acceptance: string, status: MigrationStep["status"] = "not-started", requiresOwner = false): MigrationStep => ({
  stepId,
  ordinal: ++ord,
  title,
  repo,
  dependsOn,
  effortDays,
  effortStatus: "hypothesis",
  status,
  requiresOwner,
  acceptance,
});

export const steps: MigrationStep[] = [
  step("s-record", "Record the target positioning, the fleet placement and this gap as an ontology", "kotoba-lang/murakumo", [], 1, "docs/positioning-gap.md and .json are generated by CI from osdk/positioning-gap.", "done"),
  step("s-split-kusanagi", "Create kotoba-lang/kusanagi and move engine/, bench/, engine docs and these ontologies there with history", "kotoba-lang/kusanagi", ["s-record"], 1, "kotoba-lang/kusanagi holds engine/ and bench/ with their git history; kotoba-lang/murakumo keeps only pointers to them (repo plan rp-*).", "in-progress"),
  step("amu-msl-kir2", "Amu emits MSL from KIR v2 for the engine's kernel set", "kotoba-lang/amu", [], 8, "bin/amu writes each engine kernel as MSL; output equals the hand kernel's on the oracle prompt."),
  step("amu-vulkan-exec", "Amu route B: an Amu-built program reaches Vulkan on Linux (ADR 0375)", "kotoba-lang/amu", [], 20, "An Amu-built x86_64-linux program runs a KIR v2 SPIR-V module on RADV with the byte-identical result recorded in ADR 0374."),
  step("amu-wgsl", "Amu SPIR-V -> WGSL translator covers the engine's kernels (ADR 0379)", "kotoba-lang/amu", [], 12, "Every engine kernel translates and runs on WebGPU with the SPIR-V result."),
  step("amu-android", "Amu qualifies an Android Bionic program target", "kotoba-lang/amu", [], 10, "An Amu-built program runs inside the Awai OS VM through linker64 under the native CDCI gate."),
  step("amu-cuda", "Amu selfhost CUDA route (PTX emission + executor)", "kotoba-lang/amu", ["amu-vulkan-exec"], 25, "An Amu-built program runs a KIR v2 kernel on an NVIDIA GPU."),
  step("s-serve-v1", "E4: tokenizer, chat template and streaming /v1 served by the engine binary (started in kotoba-lang/murakumo engine/, item 1182)", "kotoba-lang/kusanagi", ["s-record"], 10, "r-api-openai acceptance on Metal.", "done"),
  step("s-embeddings", "/v1/embeddings on the engine server", "kotoba-lang/kusanagi", ["s-serve-v1"], 3, "r-api-openai fully met: /v1/embeddings answers from the engine binary and equals llama.cpp's embedding for the same GGUF within a recorded tolerance."),
  step("s-native-api", "Ollama-style /api/* on the engine server", "kotoba-lang/kusanagi", ["s-serve-v1"], 4, "r-api-native acceptance."),
  step("s-cli", "Engine CLI in Kotoba: serve, run, pull, list, ps, rm, show, stop", "kotoba-lang/kusanagi", ["s-serve-v1"], 5, "r-mm-cli acceptance."),
  step("s-model-store", "Model store, digest-pinned library manifest and Kotoba model file", "kotoba-lang/kusanagi", ["s-cli"], 6, "r-mm-library and r-mm-config acceptance."),
  step("s-move-router", "Move the TS fleet router, Orca gateway and supervisor out of the engine repo (to the Itonami app yamata)", "network-awai/app-itonami-yamata", ["s-record"], 4, "Live traffic answers from the yamata build (sha256 equal to yamata main); tools/fleet-router is gone from this repo.", "done"),
  step("s-move-control-plane", "Decide the control plane's home: it stays in kotoba-lang/murakumo as murakumo's node CLI and network library (decision d-control-plane-home)", "kotoba-lang/murakumo", ["s-record"], 0, "The decision and its evidence are recorded in this ontology; no cljk control-plane code moves.", "done"),
  step("s-retire-external", "Retire macos-client (Python/MLX, .mjs), Hermes profiles and remaining .sh/.mjs", "kotoba-lang/murakumo", ["s-split-kusanagi"], 2, "r-ops-policy acceptance in kotoba-lang/kusanagi; macos-client and Hermes profiles gone from kotoba-lang/murakumo."),
  step("s-kernels-amu", "E7: the engine loads Amu-emitted kernels only", "kotoba-lang/kusanagi", ["s-serve-v1", "amu-msl-kir2"], 10, "r-tc-kernels-amu acceptance; bench/kernels/ unused."),
  step("s-cpu", "CPU backend (aarch64, x86_64) in Kotoba", "kotoba-lang/kusanagi", ["s-serve-v1"], 12, "r-hw-cpu acceptance."),
  step("s-families", "More families: Llama, Gemma, Mistral and one MoE", "kotoba-lang/kusanagi", ["s-kernels-amu"], 15, "r-mm-families acceptance."),
  step("s-vulkan", "Vulkan backend on 7735HS / gad", "kotoba-lang/kusanagi", ["amu-vulkan-exec", "s-kernels-amu"], 10, "r-hw-vulkan acceptance."),
  step("s-offload", "Automatic GPU/CPU offload with a ps split report", "kotoba-lang/kusanagi", ["s-cpu", "s-vulkan"], 6, "r-mm-offload acceptance."),
  step("s-android", "Engine on Awai OS (CPU first)", "kotoba-lang/kusanagi", ["amu-android", "s-cpu"], 6, "r-hw-android acceptance on gad."),
  step("s-cuda", "CUDA backend", "kotoba-lang/kusanagi", ["amu-cuda", "s-kernels-amu"], 10, "r-hw-cuda acceptance."),
  step("s-wasm-wasi", "WASI component build (CPU)", "kotoba-lang/kusanagi", ["s-cpu"], 5, "r-wasm-wasi acceptance."),
  step("s-wasm-browser", "Browser build: wasm32 + WebGPU", "kotoba-lang/kusanagi", ["amu-wgsl", "s-kernels-amu", "s-cpu"], 10, "r-wasm-browser acceptance."),
  step("s-webview", "Verify the browser build in Awai OS WebView 157", "kotoba-lang/kusanagi", ["s-wasm-browser", "s-android"], 3, "r-wasm-webview acceptance."),
  step("s-readme", "Rewrite the kusanagi README engine-first (Quick start: install, kusanagi run)", "kotoba-lang/kusanagi", ["s-cli", "s-model-store", "s-split-kusanagi"], 1, "r-role-engine acceptance."),
  step("s-release", "Signed releases per target with a reproducible-digest CI job", "kotoba-lang/kusanagi", ["s-readme", "s-retire-external", "s-vulkan", "s-android", "s-wasm-browser"], 3, "r-pkg-release, r-pkg-engine-artifact and r-ops-install acceptance."),
];

// ---------------------------------------------------------------- product split (item 1185)

export const products: Product[] = [
  {
    productId: "kusanagi",
    name: "kusanagi — the inference engine",
    namesake: "草薙剣 (Kusanagi no Tsurugi)",
    namingOrigin: "The same sword as 天叢雲剣 under the name it took when it cut the grass: the blade itself, the thing that does the work. The engine is the part that runs the model.",
    role: "Ollama-like single-node inference engine: Kotoba compiled by Amu selfhost; CLI pull / run / serve, /v1 and /api, a model store; every Amu hardware target plus Amu-emitted Wasm.",
    repos: [KUS],
    surfaces: ["kusanagi CLI and local server (loopback)", "signed per-target releases (s-release)"],
    ownerDirectiveRef: SPLIT_DIRECTIVE,
    decidedAt: T,
    status: "accepted",
  },
  {
    productId: "murakumo",
    name: "murakumo — the network",
    namesake: "天叢雲剣 (Ame-no-Murakumo no Tsurugi)",
    namingOrigin: "The sword's first name, 'heavenly gathering clouds', found in the serpent's tail: the cloud the blade came out of. The network is the cloud of nodes the engine runs in.",
    role: "The network: murakumo.cloud, the public api.murakumo.cloud /v1, the fleet control plane, the node CLI and enrollment, the economy, and the fleet ontology (canonical MurakumoFleetNode).",
    repos: [MKP, "network-awai/cloud-murakumo", "network-awai/cloud-murakumo-api", "network-awai/app-murakumo"],
    surfaces: ["murakumo.cloud", "api.murakumo.cloud /v1", "murakumo node CLI"],
    ownerDirectiveRef: SPLIT_DIRECTIVE,
    decidedAt: T,
    status: "accepted",
  },
  {
    productId: "yamata",
    name: "yamata — the router",
    namesake: "八岐大蛇 (Yamata no Orochi)",
    namingOrigin: "The eight-headed, eight-tailed serpent in whose tail the sword was found: one body, many heads. The router is one front with many backends.",
    role: "The fleet router: request routing across backends (kusanagi, Splash, llama-server, Ollama), the dan-lan supervisor, the Kekkai admission gate and prefix-cache tiers, and the Orca gateway that fronts it on :18236.",
    repos: [YAM],
    surfaces: ["dan-lan router (private origin of api.murakumo.cloud)"],
    ownerDirectiveRef: `${SPLIT_DIRECTIVE}; repository created by item 1183`,
    decidedAt: T,
    status: "accepted",
  },
];

const KUS_URL = "https://github.com/kotoba-lang/kusanagi";

export const repoDecisions: RepoDecision[] = [
  {
    decisionId: "d-new-repo",
    subject: "Where the engine goes",
    chosen: "Create kotoba-lang/kusanagi and move engine/, bench/, the engine docs and osdk/ there with history (git filter-repo); kotoba-lang/murakumo stays as is under its name.",
    alternatives: [
      "Rename kotoba-lang/murakumo to kotoba-lang/kusanagi (GitHub redirects old URLs, but murakumo stays the network's name: the network code would sit under the engine's name, and the redirect breaks as soon as a repository named murakumo exists again)",
      "Keep the engine in kotoba-lang/murakumo under a kusanagi/ directory (no clean repo policy, release or CI of its own)",
    ],
    evidence: ["f-cloud-consumes-murakumo", "f-engine-small", "f-fleet-in-repo"],
    reason: "The engine is the small part (11 sources) and the network is the large, live part that other repositories pin by name; moving the small part keeps every murakumo link, pin and install path working.",
    evidenceStatus: "observed",
    status: "accepted",
    decidedAt: T,
  },
  {
    decisionId: "d-control-plane-home",
    subject: "Where the cljk control plane, node CLI, oracles and infer.edn go",
    chosen: "They stay in kotoba-lang/murakumo, which becomes murakumo's node CLI and network library.",
    alternatives: ["Move them to network-awai/cloud-murakumo (the #726 proposal, s-move-control-plane as first written)"],
    evidence: ["f-cloud-consumes-murakumo", "f-fleet-in-repo", "f-engine-small"],
    reason: "cloud-murakumo consumes this code as a library (:local/root in deps.edn and packages/api/deps.edn, overridden by its :mirror alias) and install.sh ships the node CLI from this repo; moving it would fold a library into its consumer and re-point every pin, for no gain once the engine has left.",
    evidenceStatus: "observed",
    status: "accepted",
    decidedAt: T,
  },
  {
    decisionId: "d-router-home",
    subject: "Where the fleet router goes",
    chosen: "network-awai/app-itonami-yamata, done by item 1183 (dispatch ctx_7b1d69ae2bec); this split does not touch tools/fleet-router.",
    alternatives: ["network-awai/cloud-murakumo (the #726 proposal)"],
    evidence: ["owner decision 2026-12-16 (item 1185): yamata = the router"],
    reason: "The router is its own product (yamata).",
    evidenceStatus: "observed",
    status: "accepted",
    decidedAt: T,
  },
  {
    decisionId: "d-license",
    subject: "kotoba-lang/kusanagi license",
    chosen: "Apache-2.0, the same LICENSE text as kotoba-lang/murakumo.",
    alternatives: ["any other license (requiresOwner: true under owner-gates rule 14)"],
    evidence: ["kotoba-lang/murakumo:LICENSE (Apache-2.0)", "gh repo list kotoba-lang: 31 of 42 public repositories Apache-2.0 (2026-12-16)"],
    reason: "Owner-gate rule: an owned app takes the license of the public apps in its org.",
    evidenceStatus: "observed",
    status: "accepted",
    decidedAt: T,
  },
  {
    decisionId: "d-adr-keys",
    subject: "ADRs across the split",
    chosen: "ADRs stay at kotoba-lang/murakumo:docs/adr/ keyed repo:path and are never renumbered; kusanagi starts kotoba-lang/kusanagi:docs/adr/ and numbers its own.",
    alternatives: ["Move engine-related ADRs to kusanagi"],
    evidence: ["kotoba-lang/murakumo:docs/adr/ (297 files; the infer-engine ADRs are about the control plane's distributed-inference engine, not the Kotoba engine)"],
    reason: "Owner-gate rule: ADRs are keyed by repo:path and never renumbered; none of the existing ones is about the Kotoba engine.",
    evidenceStatus: "observed",
    status: "accepted",
    decidedAt: T,
  },
  {
    decisionId: "d-legacy-sh",
    subject: "The 31 .sh gate drivers under bench/kernels that move with the engine",
    chosen: "They move with history (the engine build still runs through them until E7), frozen: kusanagi CI fails on any .sh or .mjs outside the frozen list in scripts/ci/policy.mts, and the list may only shrink; each one is replaced by a .mts driver or retired with the hand kernels at s-kernels-amu.",
    alternatives: ["Drop them from the move (breaks the engine's only build and gate path)", "Port all 41 to .mts before the move (blocks the split on unrelated work)"],
    evidence: ["import dry run of kotoba-lang/murakumo@704ed798 into kusanagi: 31 .sh/.mjs files, all under bench/kernels (kotoba-lang/kusanagi#1)", "f-engine-src"],
    reason: "Zero new .sh/.mjs is enforced from the first commit; the legacy set is visible, counted and only allowed to go down (r-ops-policy).",
    evidenceStatus: "observed",
    status: "accepted",
    decidedAt: T,
  },
  {
    decisionId: "d-ci",
    subject: "CI of kotoba-lang/kusanagi",
    chosen: "Awai-side CI: .awai/ci.json in kusanagi and one line in network-awai/awai-os awai-repo-ci-watch.json (statuses awai-vm/<job>).",
    alternatives: ["GitHub Actions (not the fix: Actions billing)"],
    evidence: ["network-awai/awai-os:android/desktop/pc-ab-device/osdk/awai-repo-ci-watch.mts (owned orgs include kotoba-lang)"],
    reason: "Owner direction for this task; the watch list is repository-agnostic.",
    evidenceStatus: "observed",
    status: "accepted",
    decidedAt: T,
  },
];

let pord = 0;
const plan = (planStepId: string, title: string, repo: string, action: RepoPlanStep["action"], dependsOn: string[], reversibility: RepoPlanStep["reversibility"], rollback: string, gate: string, status: RepoPlanStep["status"], evidenceRef: string, requiresOwner = false): RepoPlanStep => ({
  planStepId,
  ordinal: ++pord,
  title,
  repo,
  action,
  dependsOn,
  reversibility,
  rollback,
  gate,
  requiresOwner,
  status,
  evidenceRef,
});

export const repoPlan: RepoPlanStep[] = [
  plan("rp-define", "Define the split in OaC: products, component -> product, decisions, this plan", MKP, "decide", [], "reversible", "git revert of the ontology PR", "none", "done", "kotoba-lang/murakumo:osdk/positioning-gap (this PR)"),
  plan("rp-linear", "Track the split in Kotoba Labs Linear", "Linear (Kotoba Labs)", "tracking", ["rp-define"], "reversible", "close or cancel the issue", "none", "done", "AWAI-4491 (https://linear.app/kotobalabs/issue/AWAI-4491)"),
  plan("rp-create-kusanagi", "Create kotoba-lang/kusanagi (public, Apache-2.0) with README, LICENSE and .awai/ci.json", KUS, "create-repo", ["rp-define"], "reversible", "archive or delete the repository while nothing depends on it", "none", "done", KUS_URL),
  plan("rp-register-ci", "Register kotoba-lang/kusanagi in awai-repo-ci-watch.json", "network-awai/awai-os", "register-ci", ["rp-create-kusanagi"], "reversible", "remove the line and reinstall the watch agent (awai-repo-ci-watch.mts rollback)", "none", "done", "network-awai/awai-os#1193; watch agent installed from 547d16e2 (verify filesMatch); awai-vm/policy success on kusanagi main and kusanagi#1"),
  plan("rp-move-engine", "Move engine/, bench/, engine docs and osdk/ to kusanagi with history (git filter-repo)", KUS, "move-with-history", ["rp-create-kusanagi"], "reversible-with-cost", "history stays in kotoba-lang/murakumo; revert the removal there and archive kusanagi", "the E4 PR of item 1182 (engine/ in kotoba-lang/murakumo) is merged and no open PR touches engine/ or bench/", "gated", "kotoba-lang/kusanagi:scripts/import-from-murakumo.mts (kusanagi#1); dry run at 704ed798: 2,085 files, 120 commits (11 on engine/), policy and both osdk checks pass; E4 work on branch murakumo/e4-serve-v1 still unpushed"),
  plan("rp-pointers", "Remove the moved paths from kotoba-lang/murakumo and leave pointers (engine/README.md, bench/README.md, osdk/README.md)", MKP, "pointer", ["rp-move-engine"], "reversible", "git revert of the removal commit", "rp-move-engine merged in kusanagi", "gated", "kotoba-lang/murakumo"),
  plan("rp-readmes", "READMEs: kusanagi engine-first; murakumo network-first with a pointer to kusanagi and yamata", `${KUS}, ${MKP}`, "readme", ["rp-create-kusanagi"], "reversible", "git revert", "none", "in-progress", `${KUS_URL}#readme`),
  plan("rp-refs", "Retarget cross-repo engine references (cloud-murakumo, app-murakumo, awai-os) to kotoba-lang/kusanagi", "network-awai/cloud-murakumo, network-awai/app-murakumo", "retarget-refs", ["rp-move-engine"], "reversible", "git revert per repository", "rp-move-engine merged", "gated", "references to kotoba-lang/murakumo engine/ and bench/ paths"),
  plan("rp-router-yamata", "Move tools/fleet-router to network-awai/app-itonami-yamata (item 1183, not this task)", YAM, "move-with-history", ["rp-define"], "reversible-with-cost", "owned by item 1183", "item 1183", "done", "network-awai/app-itonami-yamata (kotoba-lang/murakumo#732)"),
  plan("rp-verify-live", "Verify the dan-lan router and the :18236 Orca gateway still answer after each step", "dan-lan, 21mbp", "verify-live", ["rp-pointers"], "reversible", "read-only probe; nothing to undo", "after every merged step", "in-progress", "2026-12-16 after murakumo#733: GET /v1/models and a chat completion through 127.0.0.1:18236 (dan-lan router origin) answered"),
];

export const positioningData: PositioningData = {
  asOf: AS_OF,
  positioning,
  requirements,
  referenceFeatures,
  facts,
  assessments,
  targets,
  components,
  steps,
  products,
  repoPlan,
  repoDecisions,
};
