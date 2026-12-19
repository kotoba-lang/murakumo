# Moved: fleet router

The fleet router that serves the live dan-lan fleet (router, Kekkai gate,
7735HS node profile, dan-lan supervisor, telemetry sync bridge, deployed-file
manifest and their tests) is now the Itonami app
[network-awai/app-itonami-yamata](https://github.com/network-awai/app-itonami-yamata),
with its git history from this directory. The two fixtures that were in
`deploy/fleet-router/` and `deploy/profiles/` moved with it.

The fleet is a layer above the Murakumo engine (positioning step `s-move-router`,
`docs/positioning-gap.md`). dan-lan runs the yamata `main` build; check it with
`node deployed.mts verify` in that repository.
