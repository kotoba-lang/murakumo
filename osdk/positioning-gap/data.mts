/**
 * Ontology objects: the target positioning the owner set on 2026-12-16, the
 * current state of Murakumo and Amu, and the gap between them.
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
  ReferenceFeature,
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

export const positioning: TargetPositioning[] = [
  {
    positioningId: "murakumo-2026-12",
    name: "Murakumo: an Ollama-like inference engine in Kotoba, built by Amu selfhost",
    statement:
      "Murakumo is first an inference engine for one machine, close to Ollama in use: pull a model, run it, serve it on a local OpenAI-compatible API, manage the models on disk. Its engine is Kotoba compiled by Amu selfhost, with no Node, TypeScript, C, Python or third-party engine on the engine path. It runs on every hardware backend Amu supports, and as Wasm emitted by Amu in the browser, under WASI and in the Awai OS WebView.",
    referenceProduct: "Ollama",
    referenceVersion: "v0.40.22 (2026-12-05)",
    ownerDirectiveRef:
      "owner direction 2026-12-16 (codex:murakumo-positioning-gap, item 1175): 'murakumo のポジショニングを改めて整理して, 基本的には 推論 engine, ollama に近い立場で, kotoba, amu selfhost が望ましい, また実行環境が amu 対応 hw に加えて amu 経由からの wasm も対応'",
    decidedAt: T,
    fleetPlacement:
      "The fleet router, control plane, node enrollment, economy and public gateway leave kotoba-lang/murakumo for network-awai/cloud-murakumo (which already runs the public fleet gateway). network-awai/app-murakumo keeps the cluster-ops OSDK ontology. Fleet nodes run the Murakumo engine as one backend among others; the engine never depends on the fleet.",
    fleetPlacementStatus: "proposed",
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
  positioningId: "murakumo-2026-12",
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
  req("r-role-engine", "role", "Engine first", "Murakumo's product is a single-node inference engine; running a model locally is the first thing it does.", "The README lead and Quick start install the engine and run a model with no external model server and no fleet enrollment.", 3, true, ["ol-install"]),
  req("r-role-fleet-layer", "role", "Fleet is a separate layer", "Fleet routing, control plane, enrollment and economy live outside the engine repository and the engine never imports them.", "kotoba-lang/murakumo contains no fleet router, control plane or node CLI; fleet-layer repositories hold them (the router is network-awai/app-itonami-yamata).", 2, false),
  // api
  req("r-api-openai", "api", "OpenAI-compatible /v1 from the engine", "The engine binary itself serves /v1/chat/completions (streaming), /v1/completions, /v1/models and /v1/embeddings on localhost.", "curl localhost:<port>/v1/chat/completions with stream=true against the engine binary returns tokens equal to the engine's greedy oracle.", 3, true, ["ol-openai"]),
  req("r-api-native", "api", "Ollama-style native API", "The engine serves /api/generate, /api/chat, /api/tags, /api/show, /api/ps and /api/pull with NDJSON streaming.", "An Ollama client (for example the ollama Python library) pointed at the engine lists models and completes a chat.", 1, false, ["ol-api"]),
  // model management
  req("r-mm-cli", "model-mgmt", "pull / run / serve / list / ps / rm CLI", "`murakumo pull`, `run`, `serve`, `list`, `ps`, `rm`, `show`, `stop` manage and run local models.", "Each subcommand exists in the engine CLI and a CI test runs pull -> run -> rm on a small model.", 2, true, ["ol-cli"]),
  req("r-mm-config", "model-mgmt", "Modelfile-like model config", "A declarative Kotoba model file names the weights (by digest), parameters, chat template and system prompt.", "`murakumo create -f <file>` builds a runnable model from a GGUF and the parameters show in `murakumo show`.", 1, false, ["ol-modelfile"]),
  req("r-mm-library", "model-mgmt", "Digest-pinned model library", "Models are pulled by name:tag from a library manifest; every blob is sha256-checked before use.", "`murakumo pull qwen2.5:0.5b` downloads, verifies the digest and refuses a tampered blob.", 2, false, ["ol-library"]),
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
  req("r-ops-install", "ops", "One-step install, local server", "One installer puts the engine binary on PATH; `murakumo serve` listens on a loopback port with no cloud account.", "On a clean Mac and a clean Linux box, install + `murakumo run <model>` works with no other process.", 2, false, ["ol-install"]),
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
  fact("f-engine-e4-open", "Engine /v1", "The Kotoba engine is not served through /v1; plan step E4 (tokenizer, chat template, streaming /v1 from the engine binary) is open.", "repo-history", `${MK}/docs/engine-plan.md (E4)`),
  fact("f-engine-src", "Engine sources", "engine/src/murakumo/engine/ is 11 .kotoba files (base, metal, profile, kernels/{attn,head,norm,quant,dflash,deltanet}, model/qwen35); kernels on the path are hand-written MSL until E7.", "repo-history", `${MK}/engine/src/murakumo/engine/ ; ${MK}/docs/engine-plan.md (E7)`),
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
  fact("f-yamata-live", "Fleet router as its own app", "The fleet router, Kekkai gate, 7735HS node profile, dan-lan supervisor, telemetry bridge and Orca gateway are the Itonami app network-awai/app-itonami-yamata (history from tools/fleet-router; tools/fleet-router is a pointer here). dan-lan runs the yamata main build (5029b40): deployed.mts verify 7/7 and orca-gateway install.mts verify 5/5 match by sha256; after a restart with a rollback copy (backups-pre-yamata-20261216) the router listens on 18230, 8/8 qwen4 lanes are ready and a request through :18236 is served. Tests run on the Awai VM CI plane (gad, status awai-vm/yamata), not GitHub Actions.", "live-probe", "https://github.com/network-awai/app-itonami-yamata/pull/1 ; https://github.com/network-awai/awai-os/pull/1190"),
  fact("f-cloud-has-gateway", "cloud-murakumo", "network-awai/cloud-murakumo already runs the public fleet gateway (packages/api fleet_gateway_origin.js, api.murakumo.cloud).", "repo-history", `network-awai/cloud-murakumo#374 ; ${EC}#implementation-variants`),
  fact("f-sh-mjs", "Repository policy", "81 tracked .sh / .mjs files in kotoba-lang/murakumo (scripts/, test/, macos-client/, release/).", "repo-history", "git ls-files '*.sh' '*.mjs' | wc -l at b03c2d8a"),
  fact("f-no-release", "Releases", "kotoba-lang/murakumo has no GitHub release; install.sh installs the node CLI from murakumo.cloud.", "repo-history", `${EC}#rows`),
  fact("f-published-bench", "Benchmarks", "Every README speed number links a bench/published record with raw-data sha256 (AWAI-18).", "repo-history", `${MK}/bench/published/index.json`),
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
  gap("r-role-engine", "conflicting", ["f-readme-lead", "f-live-path", "f-engine-e4-open"], ["s-serve-v1", "s-cli", "s-readme"], "The README calls Murakumo an engine, but its Quick start enrolls a node in front of another model server, and live traffic is served by Splash."),
  gap("r-role-fleet-layer", "conflicting", ["f-fleet-in-repo", "f-cloud-has-gateway", "f-yamata-live"], ["s-move-router", "s-move-control-plane"], "The fleet router has left this repository (yamata); the cljk control plane is still here."),
  gap("r-api-openai", "missing", ["f-engine-e4-open", "f-live-path"], ["s-serve-v1"], "/v1 exists only on the fleet router, which forwards to Splash or llama-server."),
  gap("r-api-native", "missing", ["f-no-native-api"], ["s-native-api"], "Ollama clients work against the fleet only because the backends are Ollama/llama-server."),
  gap("r-mm-cli", "missing", ["f-no-model-cli"], ["s-cli"], "The current CLI manages a node, not models."),
  gap("r-mm-config", "partial", ["f-infer-registry"], ["s-model-store"], "infer.edn and engine/profile.kotoba describe models, but for shard plans and kernel profiles, not as a user model file.", "hypothesis"),
  gap("r-mm-library", "partial", ["f-engine-oracle-gate", "f-infer-registry"], ["s-model-store"], "Digest checks exist before load; there is no pull by name:tag or library manifest."),
  gap("r-mm-gguf", "met", ["f-engine-gguf"], [], "Q8_0 and Q4_K_M GGUF load and match the oracle."),
  gap("r-mm-families", "partial", ["f-engine-families"], ["s-families"], "Two families (Qwen2.5, Qwen3.5); no MoE."),
  gap("r-mm-offload", "missing", ["f-no-offload", "f-engine-metal-only"], ["s-cpu", "s-offload"], "Needs a CPU path first.", "hypothesis"),
  gap("r-lang-kotoba", "partial", ["f-engine-src"], ["s-kernels-amu"], "Host code is Kotoba; kernels are hand-written MSL text."),
  gap("r-lang-no-ext-runtime", "conflicting", ["f-live-path", "f-splash-dependency", "f-fleet-in-repo"], ["s-serve-v1", "s-move-router", "s-retire-external"], "The engine itself has none, but Murakumo as shipped serves through Node + Splash, and the repo carries Hermes profiles and a Python MLX engine."),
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
  gap("r-ops-policy", "conflicting", ["f-sh-mjs"], ["s-move-control-plane", "s-retire-external"], "81 .sh/.mjs files; most belong to the control plane and leave with it."),
  gap("r-pkg-release", "missing", ["f-no-release"], ["s-release"], "No release of any kind."),
  gap("r-pkg-engine-artifact", "missing", ["f-no-release", "f-fleet-in-repo"], ["s-move-control-plane", "s-release"], "Nothing packages the engine on its own today."),
];

// ---------------------------------------------------------------- execution targets

const tgt = (x: Omit<ExecutionTarget, "status" | "observedAt"> & { status?: EvidenceStatus }): ExecutionTarget => ({
  status: "observed",
  observedAt: T,
  ...x,
});

export const targets: ExecutionTarget[] = [
  tgt({ targetId: "t-metal-macos-arm64", kind: "hw", name: "Apple silicon GPU (Metal)", isa: "aarch64-macos", gpuApi: "Metal", amuSupport: "partial", amuEvidenceRef: "f-amu-metal (ADR 0405 first slice)", engineSupport: "experimental", engineEvidenceRef: "f-engine-gguf (token-exact, not served)", ownedDeviceVerification: "verified", ownedDevice: "MacBook Pro M1 Max 32 GB (bench records 2026-11-15..17)", ollamaSupport: "yes", requirementId: "r-hw-metal" }),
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

export const components: Component[] = [
  { componentId: "c-kotoba-engine", name: "Kotoba Metal engine", repoPath: "kotoba-lang/murakumo:engine/", languageRuntime: "Kotoba (Amu selfhost)", disposition: "keep", destination: "kotoba-lang/murakumo (the product)", reason: "It is the engine the positioning is about.", migrationStepId: "s-serve-v1" },
  { componentId: "c-hand-msl", name: "Hand-written MSL kernels", repoPath: "kotoba-lang/murakumo:bench/kernels/", languageRuntime: "MSL text", disposition: "retire", destination: "replaced by Amu KIR v2 emission (E7)", reason: "The engine path must be Kotoba-only.", migrationStepId: "s-kernels-amu" },
  { componentId: "c-ts-router", name: "TypeScript fleet router (yamata)", repoPath: "network-awai/app-itonami-yamata:/ (was kotoba-lang/murakumo:tools/fleet-router/)", languageRuntime: "TypeScript .mts on Node", disposition: "move", destination: "network-awai/app-itonami-yamata (Itonami app, owner decision 2026-12-16)", reason: "Fleet routing is a layer above the engine; it serves live traffic, so it moved rather than retired. yamata is engine-neutral and knows backends by role.", migrationStepId: "s-move-router" },
  { componentId: "c-orca-gateway", name: "Orca gateway murakumo-qwen4-mcp", repoPath: "network-awai/app-itonami-yamata:orca-gateway/ (was network-awai/cloud-murakumo:packages/api/tools/orca-local-gateway/, cloud-murakumo#375, #378)", languageRuntime: "TypeScript .mts on Node 24", disposition: "move", destination: "network-awai/app-itonami-yamata (client adapter of the router)", reason: "Its primary path is the router's private origin contract (ssh forward to :18230, origin token by path, /health); api.murakumo.cloud is only its failover URL, so it changes with the router. Moved with unchanged bytes; the live :18236 gateway was not restarted and install.mts verify matches 5/5.", migrationStepId: "s-move-router" },
  { componentId: "c-dan-supervisor", name: "dan-lan fleet supervisor and deployed-file manifest", repoPath: "network-awai/app-itonami-yamata:dan-fleet-supervisor.mts, deployed.mts (was kotoba-lang/murakumo:tools/fleet-router/, #727)", languageRuntime: "TypeScript .mts on Node", disposition: "move", destination: "network-awai/app-itonami-yamata (with the router)", reason: "It imports router-service.mts, so it moved with the router; dan-lan was redeployed from yamata main and deployed.mts verify matches 7/7. CI runs on the Awai VM plane (awai-vm/yamata), so no billing-blocked job is involved.", migrationStepId: "s-move-router" },
  { componentId: "c-cljk-control-plane", name: "cljk control plane and node CLI", repoPath: "kotoba-lang/murakumo:src/murakumo/", languageRuntime: "cljk (kbb)", disposition: "move", destination: "network-awai/cloud-murakumo", reason: "Enrollment, fleet, economy and artifact replication are fleet concerns.", migrationStepId: "s-move-control-plane" },
  { componentId: "c-decision-oracles", name: "Kotoba decision-core oracles", repoPath: "kotoba-lang/murakumo:kotoba/*_core.kotoba", languageRuntime: "Kotoba", disposition: "move", destination: "network-awai/cloud-murakumo (with the control plane they check)", reason: "They are oracles for fleet decisions, not for the engine.", migrationStepId: "s-move-control-plane" },
  { componentId: "c-infer-edn", name: "infer.edn distributed registry", repoPath: "kotoba-lang/murakumo:infer.edn", languageRuntime: "EDN", disposition: "move", destination: "network-awai/cloud-murakumo; replaced in the engine by the Kotoba model file", reason: "Shard plans are fleet data.", migrationStepId: "s-move-control-plane" },
  { componentId: "c-splash", name: "Splash dependency", repoPath: "dan-lan fleet nodes: /opt/homebrew/Cellar/splash", languageRuntime: "third-party engine (Apache-2.0)", disposition: "move", destination: "network-awai/app-itonami-yamata backend list (an external backend by role, outside the engine)", reason: "A third-party engine cannot be on Murakumo's engine path (KOTOBA-262); the fleet may keep it as a backend until the engine is benchmarked on M4.", migrationStepId: "s-move-router" },
  { componentId: "c-llamacpp-ollama-backends", name: "llama-server / Ollama backend profiles", repoPath: "network-awai/app-itonami-yamata:node-7735hs.mts (was kotoba-lang/murakumo:tools/fleet-router/node-7735hs.mts)", languageRuntime: "TypeScript", disposition: "move", destination: "network-awai/app-itonami-yamata", reason: "Backends of the fleet, not of the engine.", migrationStepId: "s-move-router" },
  { componentId: "c-macos-client", name: "macOS menu-bar client and MLX engine", repoPath: "kotoba-lang/murakumo:macos-client/", languageRuntime: "Swift + .mjs + Python (mlx-engine.py)", disposition: "retire", destination: "none (the engine CLI replaces it)", reason: "Python/MLX is an external runtime; .mjs violates repository policy.", migrationStepId: "s-retire-external" },
  { componentId: "c-hermes", name: "Hermes bot profiles", repoPath: "kotoba-lang/murakumo:hermes/", languageRuntime: "Hermes profiles", disposition: "retire", destination: "none", reason: "Owner decision: never depend on, fork or track Hermes (KOTOBA-262).", migrationStepId: "s-retire-external" },
  { componentId: "c-cloud-api", name: "cloud-murakumo-api Worker", repoPath: "network-awai/cloud-murakumo-api:/", languageRuntime: "ClojureScript -> JS Worker", disposition: "keep", destination: "network-awai (already outside the engine repo)", reason: "Public API layer; stays where it is.", migrationStepId: "s-move-router" },
  { componentId: "c-app-osdk", name: "app-murakumo cluster-ops ontology", repoPath: "network-awai/app-murakumo:osdk/", languageRuntime: "TypeScript (@osdk/maker) + Kotoba OaC", disposition: "keep", destination: "network-awai/app-murakumo", reason: "Fleet operations ontology; outside the engine.", migrationStepId: "s-move-router" },
  { componentId: "c-osdk-ontologies", name: "Engine comparison and positioning ontologies", repoPath: "kotoba-lang/murakumo:osdk/", languageRuntime: "TypeScript (@osdk/maker) + Kotoba OaC", disposition: "keep", destination: "kotoba-lang/murakumo", reason: "They describe the engine and its gap.", migrationStepId: "s-record" },
  { componentId: "c-readme", name: "README positioning", repoPath: "kotoba-lang/murakumo:README.md", languageRuntime: "Markdown", disposition: "keep", destination: "kotoba-lang/murakumo (rewritten engine-first)", reason: "Lead already says engine; Quick start and the fleet sections must change once the engine CLI exists.", migrationStepId: "s-readme" },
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
  step("amu-msl-kir2", "Amu emits MSL from KIR v2 for the engine's kernel set", "kotoba-lang/amu", [], 8, "bin/amu writes each engine kernel as MSL; output equals the hand kernel's on the oracle prompt."),
  step("amu-vulkan-exec", "Amu route B: an Amu-built program reaches Vulkan on Linux (ADR 0375)", "kotoba-lang/amu", [], 20, "An Amu-built x86_64-linux program runs a KIR v2 SPIR-V module on RADV with the byte-identical result recorded in ADR 0374."),
  step("amu-wgsl", "Amu SPIR-V -> WGSL translator covers the engine's kernels (ADR 0379)", "kotoba-lang/amu", [], 12, "Every engine kernel translates and runs on WebGPU with the SPIR-V result."),
  step("amu-android", "Amu qualifies an Android Bionic program target", "kotoba-lang/amu", [], 10, "An Amu-built program runs inside the Awai OS VM through linker64 under the native CDCI gate."),
  step("amu-cuda", "Amu selfhost CUDA route (PTX emission + executor)", "kotoba-lang/amu", ["amu-vulkan-exec"], 25, "An Amu-built program runs a KIR v2 kernel on an NVIDIA GPU."),
  step("s-serve-v1", "E4: tokenizer, chat template and streaming /v1 served by the engine binary", "kotoba-lang/murakumo", ["s-record"], 10, "r-api-openai acceptance on Metal."),
  step("s-native-api", "Ollama-style /api/* on the engine server", "kotoba-lang/murakumo", ["s-serve-v1"], 4, "r-api-native acceptance."),
  step("s-cli", "Engine CLI in Kotoba: serve, run, pull, list, ps, rm, show, stop", "kotoba-lang/murakumo", ["s-serve-v1"], 5, "r-mm-cli acceptance."),
  step("s-model-store", "Model store, digest-pinned library manifest and Kotoba model file", "kotoba-lang/murakumo", ["s-cli"], 6, "r-mm-library and r-mm-config acceptance."),
  step("s-move-router", "Move the TS fleet router, Orca gateway and supervisor out of the engine repo (to the Itonami app yamata)", "network-awai/app-itonami-yamata", ["s-record"], 4, "Live traffic answers from the yamata build (sha256 equal to yamata main); tools/fleet-router is gone from this repo.", "done"),
  step("s-move-control-plane", "Move the cljk control plane, node CLI, oracles and infer.edn to cloud-murakumo", "network-awai/cloud-murakumo", ["s-move-router"], 8, "src/murakumo, kotoba/*_core.kotoba and infer.edn are gone from this repo; their tests pass in cloud-murakumo."),
  step("s-retire-external", "Retire macos-client (Python/MLX, .mjs), Hermes profiles and remaining .sh/.mjs", "kotoba-lang/murakumo", ["s-move-control-plane"], 2, "r-ops-policy acceptance; no Hermes or Python in the repo."),
  step("s-kernels-amu", "E7: the engine loads Amu-emitted kernels only", "kotoba-lang/murakumo", ["s-serve-v1", "amu-msl-kir2"], 10, "r-tc-kernels-amu acceptance; bench/kernels/ unused."),
  step("s-cpu", "CPU backend (aarch64, x86_64) in Kotoba", "kotoba-lang/murakumo", ["s-serve-v1"], 12, "r-hw-cpu acceptance."),
  step("s-families", "More families: Llama, Gemma, Mistral and one MoE", "kotoba-lang/murakumo", ["s-kernels-amu"], 15, "r-mm-families acceptance."),
  step("s-vulkan", "Vulkan backend on 7735HS / gad", "kotoba-lang/murakumo", ["amu-vulkan-exec", "s-kernels-amu"], 10, "r-hw-vulkan acceptance."),
  step("s-offload", "Automatic GPU/CPU offload with a ps split report", "kotoba-lang/murakumo", ["s-cpu", "s-vulkan"], 6, "r-mm-offload acceptance."),
  step("s-android", "Engine on Awai OS (CPU first)", "kotoba-lang/murakumo", ["amu-android", "s-cpu"], 6, "r-hw-android acceptance on gad."),
  step("s-cuda", "CUDA backend", "kotoba-lang/murakumo", ["amu-cuda", "s-kernels-amu"], 10, "r-hw-cuda acceptance."),
  step("s-wasm-wasi", "WASI component build (CPU)", "kotoba-lang/murakumo", ["s-cpu"], 5, "r-wasm-wasi acceptance."),
  step("s-wasm-browser", "Browser build: wasm32 + WebGPU", "kotoba-lang/murakumo", ["amu-wgsl", "s-kernels-amu", "s-cpu"], 10, "r-wasm-browser acceptance."),
  step("s-webview", "Verify the browser build in Awai OS WebView 157", "kotoba-lang/murakumo", ["s-wasm-browser", "s-android"], 3, "r-wasm-webview acceptance."),
  step("s-readme", "Rewrite README engine-first (Quick start: install, murakumo run)", "kotoba-lang/murakumo", ["s-cli", "s-model-store", "s-move-control-plane"], 1, "r-role-engine acceptance."),
  step("s-release", "Signed releases per target with a reproducible-digest CI job", "kotoba-lang/murakumo", ["s-readme", "s-retire-external", "s-vulkan", "s-android", "s-wasm-browser"], 3, "r-pkg-release, r-pkg-engine-artifact and r-ops-install acceptance."),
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
};
