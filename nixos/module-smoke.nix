let
  lib = (import <nixpkgs> { }).lib;
  enabled = (import <nixpkgs/nixos> {
    configuration = {
      imports = [ ./node.nix ];
      system.stateVersion = "25.05";
      services.murakumoNode = {
        enable = true;
        cliPath = "/opt/murakumo-cli/current/murakumo";
        claimResponder.enable = true;
        participation.enable = true;
        nodeName = "smoke-node";
        model = "smoke-model";
        onboard.enable = true;
        report.enable = true;
        console.enable = true;
      };
      networking.networkmanager.enable = true;
    };
  }).config;
  disabled = (import <nixpkgs/nixos> {
    configuration = {
      imports = [ ./node.nix ];
      system.stateVersion = "25.05";
    };
  }).config;
  enabled7735hs = (import <nixpkgs/nixos> {
    configuration = {
      imports = [ ./node-7735hs.nix ];
      system.stateVersion = "25.05";
      services.murakumoNode = {
        enable = true;
        cliPath = "/opt/murakumo-cli/current/murakumo";
        participation.enable = true;
        nodeName = "7735hs-609d34";
        model = "qwen3.8-27b-iq3-xxs";
      };
      services.murakumoNode7735hs = {
        enable = true;
        llamaServerPath = "/opt/murakumo-llama/bin/llama-server";
        modelPath = "/var/lib/murakumo/models/Qwen3.8-27B-IQ3_XXS.gguf";
        modelAlias = "qwen3.8-27b-iq3-xxs";
      };
    };
  }).config;
  disabled7735hs = (import <nixpkgs/nixos> {
    configuration = {
      imports = [ ./node-7735hs.nix ];
      system.stateVersion = "25.05";
    };
  }).config;
  services = enabled.systemd.services;
  timers = enabled.systemd.timers;
  services7735hs = enabled7735hs.systemd.services;
  llama7735hs = services7735hs.murakumo-llama-7735hs;
  hasSysPkg = prefix:
    lib.any (p: lib.hasPrefix prefix (p.name or "")) enabled7735hs.environment.systemPackages;
  murakumo7735hsAssertions =
    lib.filter (a: lib.hasInfix "murakumoNode7735hs" a.message) enabled7735hs.assertions;
in
assert builtins.hasAttr "murakumo-claim" services;
assert builtins.hasAttr "murakumo-claim" timers;
assert builtins.hasAttr "murakumo-idle" services;
assert enabled.services.murakumoNode.participation.enable;
assert lib.hasInfix "--idle-only" services.murakumo-idle.script;
assert services.murakumo-claim.environment.MURAKUMO_NODE_IDENTITY_FILE == "/var/lib/murakumo/device-identity.json";
assert builtins.hasAttr "murakumo-console" services;
assert lib.hasInfix "node console" services.murakumo-console.script;
assert services.murakumo-console.serviceConfig.TTYPath == "/dev/tty1";
assert builtins.elem "getty@tty1.service" services.murakumo-console.conflicts;
assert services.murakumo-console.environment.TERM == "linux";
assert services.murakumo-console.environment.MURAKUMO_STATE_DIR == "/var/lib/murakumo";
assert services.murakumo-report.environment.MURAKUMO_STATE_DIR == "/var/lib/murakumo";
assert builtins.elem "-/var/lib/murakumo" services.murakumo-report.serviceConfig.ReadWritePaths;
assert services.murakumo-claim.environment.MURAKUMO_ONBOARD_DIR == "/var/lib/murakumo/onboard";
assert builtins.elem "-/var/lib/murakumo/onboard" services.murakumo-claim.serviceConfig.ReadWritePaths;
assert !(builtins.hasAttr "murakumo-console" disabled.systemd.services);
assert builtins.hasAttr "murakumo-report" services;
assert builtins.hasAttr "murakumo-report" timers;
assert lib.hasInfix "node report" services.murakumo-report.script;
assert lib.hasInfix "--once" services.murakumo-report.script;
assert timers.murakumo-report.timerConfig.OnUnitActiveSec == "60s";
assert services.murakumo-report.serviceConfig.SuccessExitStatus == "4";
assert !(builtins.hasAttr "murakumo-report" disabled.systemd.services);
assert builtins.hasAttr "murakumo-onboard" services;
assert lib.hasInfix "node onboard" services.murakumo-onboard.script;
assert lib.hasInfix "--state-dir /var/lib/murakumo/onboard" services.murakumo-onboard.script;
assert lib.hasInfix "--keyfile-dir /etc/NetworkManager/system-connections" services.murakumo-onboard.script;
assert !(lib.hasInfix "--play-cmd" services.murakumo-onboard.script);
assert services.murakumo-onboard.environment.MURAKUMO_ONBOARD_DIR == "/var/lib/murakumo/onboard";
assert builtins.elem "!/var/lib/murakumo/onboard/closed" services.murakumo-onboard.unitConfig.ConditionPathExists;
assert services.murakumo-onboard.serviceConfig.RestartPreventExitStatus == "4";
assert !(builtins.hasAttr "murakumo-claim" disabled.systemd.services);
assert !(builtins.hasAttr "murakumo-onboard" disabled.systemd.services);
assert !(builtins.hasAttr "murakumo-idle" disabled.systemd.services);
assert builtins.hasAttr "murakumo-llama-7735hs" services7735hs;
assert !(builtins.hasAttr "murakumo-llama-7735hs" disabled7735hs.systemd.services);
assert enabled7735hs.hardware.graphics.enable;
assert hasSysPkg "mesa";
assert hasSysPkg "vulkan-loader";
assert hasSysPkg "vulkan-tools";
assert builtins.elem "render" llama7735hs.serviceConfig.SupplementaryGroups;
assert builtins.elem "video" llama7735hs.serviceConfig.SupplementaryGroups;
assert builtins.elem "/dev/dri/renderD128" llama7735hs.unitConfig.ConditionPathExists;
assert lib.hasInfix "--host" llama7735hs.serviceConfig.ExecStart;
assert lib.hasInfix "127.0.0.1" llama7735hs.serviceConfig.ExecStart;
assert lib.hasInfix "--cache-reuse" llama7735hs.serviceConfig.ExecStart;
assert lib.hasInfix "-ngl" llama7735hs.serviceConfig.ExecStart;
assert lib.hasInfix "draft-mtp" llama7735hs.serviceConfig.ExecStart;
assert lib.hasInfix "ggml_vulkan" llama7735hs.environment.MURAKUMO_VULKAN_MARKER;
assert lib.hasInfix "murakumo-7735hs-vulkan-check.cjs" llama7735hs.serviceConfig.ExecStartPre;
assert enabled7735hs.services.murakumoNode.localUrl == "http://127.0.0.1:8097/v1";
assert builtins.length murakumo7735hsAssertions == 6;
assert lib.all (a: a.assertion) murakumo7735hsAssertions;
true
