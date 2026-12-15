{ config, lib, pkgs, ... }:

let
  cfg = config.services.murakumoNode7735hs;
  inherit (lib) mkEnableOption mkIf mkOption types;

  ggmlVulkanCheckScript = pkgs.writeText "murakumo-7735hs-vulkan-check.cjs" ''
    'use strict';
    const fs = require('node:fs');
    const cp = require('node:child_process');
    const renderDev = process.env.MURAKUMO_RENDER_DEVICE || '/dev/dri/renderD128';
    const llamaBin = process.env.MURAKUMO_LLAMA_SERVER;
    const marker = process.env.MURAKUMO_VULKAN_MARKER || 'ggml_vulkan';
    fs.accessSync(renderDev, fs.constants.R_OK | fs.constants.W_OK);
    const out = cp.execFileSync(llamaBin, ['--list-devices'], { encoding: 'utf8', timeout: 15000 });
    if (!out.includes(marker) && !out.includes('Vulkan0')) {
      console.error('FAIL-CLOSED: ggml_vulkan device missing from llama-server --list-devices output');
      process.exit(1);
    }
  '';

  llamaArgs =
    [
      cfg.llamaServerPath
      "--model"
      cfg.modelPath
      "--alias"
      cfg.modelAlias
      "--host"
      cfg.host
      "--port"
      (toString cfg.port)
      "--ctx-size"
      (toString cfg.contextSize)
      "--parallel"
      (toString cfg.parallelSlots)
      "-ngl"
      (toString cfg.gpuLayers)
      "--flash-attn"
      "on"
      "--cache-reuse"
      (toString cfg.cacheReuseTokens)
      "--jinja"
      "--no-webui"
    ]
    ++ lib.optionals cfg.enableMtpSpeculative [
      "--spec-type"
      "draft-mtp"
      "--draft-max"
      (toString cfg.mtpDraftMax)
    ]
    ++ cfg.extraArgs;

  hasPkgPrefix = prefix:
    lib.any (p: lib.hasPrefix prefix (p.name or "")) config.environment.systemPackages;
in
{
  imports = [ ./node.nix ];

  options.services.murakumoNode7735hs = {
    enable = mkEnableOption "AMD Ryzen 7 7735HS (Radeon 680M RADV Vulkan) Murakumo inference profile";

    llamaServerPath = mkOption {
      type = types.str;
      default = "/opt/murakumo-llama/bin/llama-server";
      description = "Absolute path to the Vulkan-enabled llama-server binary.";
    };

    modelPath = mkOption {
      type = types.str;
      default = "";
      description = "Absolute path to the GGUF model served by loopback llama-server.";
    };

    modelAlias = mkOption {
      type = types.str;
      default = "qwen3.8-27b-iq3-xxs";
      description = "Public model ID alias advertised by llama-server.";
    };

    host = mkOption {
      type = types.str;
      default = "127.0.0.1";
      description = "Loopback bind host for llama-server (127.0.0.1 or ::1).";
    };

    port = mkOption {
      type = types.port;
      default = 8097;
      description = "Loopback TCP port for llama-server.";
    };

    contextSize = mkOption {
      type = types.ints.between 2048 131072;
      default = 32768;
      description = "Total context window tokens for llama-server.";
    };

    parallelSlots = mkOption {
      type = types.ints.between 1 32;
      default = 4;
      description = "Number of concurrent inference slots for agent-batch throughput on Radeon 680M 12 CU.";
    };

    cacheReuseTokens = mkOption {
      type = types.ints.positive;
      default = 256;
      description = "Minimum token chunk size for prefix cache reuse (--cache-reuse).";
    };

    gpuLayers = mkOption {
      type = types.ints.positive;
      default = 999;
      description = "Number of layers offloaded to Radeon 680M Vulkan (-ngl).";
    };

    enableMtpSpeculative = mkOption {
      type = types.bool;
      default = true;
      description = "Enable MTP speculative decoding on Radeon 680M 12 CU (per Rembrandt ADR).";
    };

    mtpDraftMax = mkOption {
      type = types.ints.between 1 8;
      default = 3;
      description = "Maximum draft tokens for MTP speculative decoding (--draft-max).";
    };

    user = mkOption {
      type = types.str;
      default = "murakumo-infer";
      description = "System user running loopback llama-server with render/video supplemental groups.";
    };

    group = mkOption {
      type = types.str;
      default = "murakumo-infer";
      description = "Primary system group for the llama-server service.";
    };

    renderDevice = mkOption {
      type = types.str;
      default = "/dev/dri/renderD128";
      description = "DRI render node for AMD Radeon 680M Vulkan execution.";
    };

    requireVulkanGpu = mkOption {
      type = types.bool;
      default = true;
      description = "Fail-closed if Vulkan userland, render/video groups, /dev/dri/renderD128, or ggml_vulkan readiness is missing.";
    };

    vulkanReadinessMarker = mkOption {
      type = types.str;
      default = "ggml_vulkan: Found";
      description = "Expected readiness marker in llama-server Vulkan device enumeration.";
    };

    extraArgs = mkOption {
      type = types.listOf types.str;
      default = [ ];
      description = "Additional llama-server command-line arguments.";
    };
  };

  config = mkIf cfg.enable {
    assertions = [
      {
        assertion = lib.hasPrefix "/" cfg.llamaServerPath;
        message = "services.murakumoNode7735hs.llamaServerPath must be an absolute path.";
      }
      {
        assertion = lib.hasPrefix "/" cfg.modelPath;
        message = "services.murakumoNode7735hs.modelPath must be an absolute path to a GGUF file.";
      }
      {
        assertion = builtins.elem cfg.host [ "127.0.0.1" "::1" ];
        message = "services.murakumoNode7735hs.host must bind loopback (127.0.0.1 or ::1).";
      }
      {
        assertion = !cfg.requireVulkanGpu || (
          config.hardware.graphics.enable
          && hasPkgPrefix "mesa"
          && hasPkgPrefix "vulkan-loader"
          && hasPkgPrefix "vulkan-tools"
        );
        message = "services.murakumoNode7735hs requires hardware.graphics.enable and Vulkan userland packages (mesa, vulkan-loader, vulkan-tools).";
      }
      {
        assertion = !cfg.requireVulkanGpu || (
          builtins.elem "render" config.systemd.services.murakumo-llama-7735hs.serviceConfig.SupplementaryGroups
          && builtins.elem "video" config.systemd.services.murakumo-llama-7735hs.serviceConfig.SupplementaryGroups
        );
        message = "services.murakumoNode7735hs requires render and video supplemental groups for /dev/dri/renderD128 Vulkan access.";
      }
      {
        assertion = !cfg.requireVulkanGpu || (
          lib.hasInfix "ggml_vulkan" cfg.vulkanReadinessMarker
          && builtins.hasAttr "ExecStartPre" config.systemd.services.murakumo-llama-7735hs.serviceConfig
        );
        message = "services.murakumoNode7735hs requires the ggml_vulkan readiness check (ExecStartPre) when requireVulkanGpu is true.";
      }
    ];

    hardware.graphics.enable = true;

    environment.systemPackages = [
      pkgs.mesa
      pkgs.vulkan-loader
      pkgs.vulkan-tools
    ];

    users.groups = lib.mkIf (cfg.group == "murakumo-infer") {
      murakumo-infer = { };
    };

    users.users = lib.mkIf (cfg.user == "murakumo-infer") {
      murakumo-infer = {
        isSystemUser = true;
        group = cfg.group;
        extraGroups = [ "render" "video" ];
        description = "Murakumo 7735HS Vulkan inference service user";
      };
    };

    services.murakumoNode.localUrl = lib.mkDefault "http://${cfg.host}:${toString cfg.port}/v1";

    systemd.services.murakumo-llama-7735hs = {
      description = "Loopback llama-server for AMD Ryzen 7 7735HS (Radeon 680M RADV Vulkan)";
      after = [ "network-online.target" ];
      wants = [ "network-online.target" ];
      wantedBy = [ "multi-user.target" ];
      unitConfig.ConditionPathExists = lib.optionals cfg.requireVulkanGpu [ cfg.renderDevice ];
      environment = {
        AMD_VULKAN_ICD = "RADV";
        MURAKUMO_RENDER_DEVICE = cfg.renderDevice;
        MURAKUMO_LLAMA_SERVER = cfg.llamaServerPath;
        MURAKUMO_VULKAN_MARKER = cfg.vulkanReadinessMarker;
      };
      serviceConfig =
        {
          Type = "simple";
          User = cfg.user;
          Group = cfg.group;
          SupplementaryGroups = [ "render" "video" ];
          DeviceAllow = [ "${cfg.renderDevice} rw" "char-drm rw" ];
          PrivateDevices = false;
          NoNewPrivileges = true;
          PrivateTmp = true;
          ProtectSystem = "strict";
          ProtectHome = true;
          RestrictAddressFamilies = [ "AF_INET" "AF_INET6" "AF_UNIX" ];
          ExecStart = lib.escapeShellArgs llamaArgs;
          Restart = "on-failure";
          RestartSec = "5s";
          TimeoutStartSec = 0;
          TimeoutStopSec = 30;
        }
        // lib.optionalAttrs cfg.requireVulkanGpu {
          ExecStartPre = "${pkgs.nodejs}/bin/node ${ggmlVulkanCheckScript}";
        };
    };
  };
}
