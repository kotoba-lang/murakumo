Batch 4 is finished except for three waits: murakumo rollout, the kaikei republish and KOTOBA-997. This session's writes are in the ledger and Linear.

OUTCOMES (44 issues in the lane): fixed 22, done-verified 1, superseded 1, owner 7, partial 6, blocked 1, active-elsewhere 6.
BEFORE -> AFTER this batch: fixed 19 -> 22, owner 3 -> 7, partial 9 -> 6. 4152, 4195, 4196 -> fixed. 4166, 4171, 4175, 4191 -> owner. 4154, 4160, 4168 stay partial, with less left.

MERGED (own checks green on the head)
- https://github.com/network-awai/awai-os/pull/1444 , https://github.com/network-awai/app-deai/pull/18 , https://github.com/com-junkawasaki/west-manifest/pull/430
- https://github.com/kotoba-lang/murakumo/pull/752 and /753 (4154): ledger in memory only, private gateway job ids; both off by default
- https://github.com/cloud-itonami/app-itonami-kaikei/pull/33 (4152): confirmation cards. main could not be built since #30; 3 files restored
- https://github.com/cloud-itonami/app-itonami-cloud-itonami-isic-649/pull/11 (4191): seed in the macOS keychain, .cljc
- https://github.com/cloud-itonami/app-itonami-cloud-itonami-app/pull/495 (4168): the new payment test found that every approved payment was refused (it failed closed); fixed. Session and mail-archive retention added

DEPLOY REVIEW (nothing deployed by me)
- yataverse Worker (#86, #504): already live, source e6ec976; a denied CID answers 451.
- kaikei (#32, #33): NOT live. itonami.cloud/sites/app/kaikei is an October copy that can still delete posted entries. Step: test an October ledger with the new code, PR to network-awai/cloud-itonami, scripts/deploy/pages.sh. I held it because two months of other changes would ship too and a damaged browser ledger cannot be rolled back.
- murakumo (#748, #749, #752, #753): needs a node and gateway rollout (deploy/fleet-resilience/ROLLOUT.md) through OSDK device Actions. Single-key nodes need topology-trust-mode first.
- suji (#10): needs a gh-pages publish; the amu binary in the local checkout does not run on this Mac.
- cloud-itonami-app (#494, #495): no server on port 1338 of this Mac; other hosts not checked.
- The rest: I found no deploy configuration in their repositories.

OWNER STEPS
- 4166: may appview/deai-cgxi8oem/ be deleted? 4171: clear/replace a whole ledger: keep, require export first, or forbid? 4172: retire the repo? 4175: licence per source, UN first. 4190: revoke the old kagi item shared/kotoba-api. 4191: decide the 6 legal items. 4193: which of 5 apps need sending.html?
- Also: 4168 which records must survive a bulk erase; 4160 ISIC/JSIC/COFOG wording and Legal #110; 4154 legal text (O10).

OPEN
- 4160: 0 of 835 apps have the static descriptor; 28 (not 21) are on the APK21 build script. KOTOBA-997: #1459 still open, 3 macOS jobs cancelled when last checked. 4177 untouched, as ordered.
- Not verified: a real keychain; the full cloud-itonami-app suite (kotobase-engine and http-parse-url repos are gone); kaikei MCP tests (32 failures, missing kotoba-lang/text pin); browser tests of kaikei ran in parts, not in CI.
- Seen, not fixed: number, card, eSIM, domain and voice authorities send the same shortened operation name. A committed settlement does not lower the recorded balance, so two invoices can each pass the funds check.
- Checkouts left: this worktree, awai-4177, and the clean clone wt/claude/awai-4172. Handan: work-cycle written for codex:AWAI-4197, crtChanged=false.
