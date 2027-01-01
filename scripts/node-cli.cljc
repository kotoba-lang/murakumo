(ns murakumo.node-cli
  "Distribution entry for the existing nbb resident; not a native runtime migration."
  (:require [murakumo.infer.poll-worker :as worker]
            [murakumo.bench :as bench]
            [murakumo.fleet-ps :as fleet-ps]
            [murakumo.fleet-health :as fleet-health]
            [murakumo.fleet.spec-cli :as spec-cli]
            [murakumo.fleet.ctl :as ctl]
            [murakumo.health :as health]
            [murakumo.infer.qa-resident :as qa]
            [murakumo.infer.resident :as resident]
            [murakumo.infer.jobs-cli :as jobs-cli]
            [murakumo.infer.jobs :as jobs]
            [murakumo.infer.replicated-topology :as topology]
            [murakumo.infer.fleet-gateway :as gateway]
            [murakumo.device-claim :as claim]
            [murakumo.device-report :as report]
            [murakumo.node-console :as node-console]
            [murakumo.node-console-qr :as node-console-qr]
            [murakumo.onboard :as onboard]
            [murakumo.wifi-share :as wifi-share]
            [murakumo.onboard-device :as onboard-device]
            [murakumo.onboard-state :as onboard-state]
            [murakumo.onboard-audio :as onboard-audio]
            [cacao.edge.mint :as mint]
            [kotoba.lang.text :as str]
            ["node:fs" :as fs] ["node:path" :as path]
            ["node:os" :as os] ["node:crypto" :as crypto]
            ["node:readline" :as readline] ["node:child_process" :as child-process]))

(defn help []
  (println "  murakumo up CONFIG.json                 Run the configured resident under OS supervision\n  murakumo jobs submit ID INPUT.json --config CLIENT.json\n  murakumo jobs status ID --config CLIENT.json\n                                          Quorum-owned text/image jobs; endpoint failover preserves IDs\n  murakumo status --config CONFIG.json     Local measured health\n  murakumo drain --config CONFIG.json      Withdraw local admission; keep running jobs\n  murakumo resume --config CONFIG.json     Restore local admission")
  (println "  murakumo resident serve --config FILE    Own local model admission, receipts, canaries and healing\n  murakumo gateway serve --config FILE     Replicated fleet entrypoint; no central slot ownership")
  (println "  murakumo resident serve-qa --config FILE  Run dedicated loopback QA inference")
  (println "  murakumo topology sign --input FILE --private-key-file FILE --output FILE\n                                          Sign a monotonic desired topology; residents only hold its public key")
  (println "Murakumo node CLI\n\n  murakumo node init                      Create a private device identity\n  murakumo node claim-once                Answer one pending buyer claim challenge\n  murakumo node report                    Send this device's signed heartbeat to the console\n  murakumo node console                   Show this box's status and a claim QR on its own screen\n  murakumo node wifi-share                Hand this PC's Wi-Fi to a headless box by sound\n  murakumo node onboard                   (box) Take a Wi-Fi profile handed over by sound\n  murakumo node doctor --model ID         Check local model and identity (read-only)\n  murakumo node check --model ID          Enroll + verify heartbeat; do not take jobs\n  murakumo node qualify --model ID        Run the local model through Community admission\n  murakumo node join --model ID           Serve Community jobs until Ctrl-C\n  murakumo node earnings                  Show earned and payable device credits\n  murakumo node payout --credits N --to 0xADDRESS\n                                          Request an operator-approved payout\n\nOptions: --name NAME --local-url http://127.0.0.1:11434/v1\n         --base https://api.murakumo.cloud\n         --authn https://auth.murakumo.cloud\n         --idle-only (join: accept new jobs only when host load and free RAM allow)\nNode.js 22+ and network access are required. Model checks and Community jobs also\nrequire a running OpenAI-compatible model server. Installation does not download\nmodels or start a service. Run check, then qualify before joining Community jobs;\na heartbeat alone does not prove job eligibility.")
  (println "\n  murakumo fleet ps [--node N] [--json]   What each fleet node runs: model servers
                                          (ctx, KV, slots), co-resident processes, units
  murakumo fleet health [--node N] [--json] Every node at once, no ssh: online, memory
                                          pressure, swap, TIME_WAIT, rails, peer (signed)")
  (println "\n  murakumo get nodes|classes|leases [-f INTENT]   Fleet state from the residents' signed reports
  murakumo describe node NAME | rollout status      One node in full / release and revision spread
  murakumo diff -f INTENT                           What applying INTENT would change
  murakumo cordon|uncordon NAME -f INTENT           Take a node out of placement (edits INTENT)
  murakumo apply -f INTENT [--dry-run] --private-key-file K --token-file T
                                          Validate, sign, send, follow until every resident holds it")
  (println "\n  murakumo spec draft [--override n:class:key=v] [--out F]  Fleet intent draft (declared + observed)
  murakumo spec lint F | plan F | drift F | converge F | mesh F --node N
                                          Validate; placement every node computes; drift; peers.edn
                                          (ADR-2610071730; read-only, signing is `topology sign`)")
  (println "  Payout also requires --owner-token-file /absolute/private/path from the buyer's device page.")
  (println "\n  murakumo bench nodes                    List tailnet nodes (name, ip, online)\n  murakumo bench run --node N --model P --engine llama|diffuse\n  murakumo bench ledger [--limit N]       Show the append-only measurement ledger\n\nMeasurements record argv, the model's bytes and hash, the host's memory and the\nengine's own output. Nothing here enrols a node or publishes a number.\n  murakumo bench --help")
  (println "\n  murakumo health check [--canary]        Probe every fleet node + the gateway, score it, record it\n  murakumo health slo | history            Availability, flapping and canary drift from the ledger\n  murakumo health heal [--apply]           Plan (or run) the one guarded self-heal\n  murakumo health --help"))

(defn identity-path []
  (or (aget js/process.env "MURAKUMO_NODE_IDENTITY_FILE")
      (.join path (or (aget js/process.env "MURAKUMO_NODE_HOME")
                      (.join path (.homedir os) ".local" "share" "murakumo-node"))
             "identity.json")))
(defn- checked-identity [raw]
  (let [pem (or (.-privateKey raw) (.-privateKeyPem raw))
        did (.-did raw)]
    (when-not (and (string? pem) (string? did))
      (throw (js/Error. "Device identity is missing its DID or private key.")))
    (let [private (.createPrivateKey crypto pem)
          _ (when-not (= "ed25519" (.-asymmetricKeyType private))
              (throw (js/Error. "Device identity key must be Ed25519.")))
          public (.export (.createPublicKey crypto private)
                          #js {:format "der" :type "spki"})
          raw-public (.subarray public (- (.-length public) 32))]
      (when-not (= did (mint/did-key-from-raw-ed25519-pub raw-public))
        (throw (js/Error. "Device identity DID does not match its private key."))))
    #js {:did did :privateKey pem}))
(defn identity []
  (let [p (identity-path)]
    (when (and (aget js/process.env "MURAKUMO_NODE_IDENTITY_FILE")
               (not (.isAbsolute path p)))
      (throw (js/Error. "MURAKUMO_NODE_IDENTITY_FILE must be absolute.")))
    (when (and (aget js/process.env "MURAKUMO_NODE_IDENTITY_FILE")
               (not (.existsSync fs p)))
      (throw (js/Error. "Externally provisioned device identity is missing.")))
    (when (.existsSync fs p)
      (let [fd (.openSync fs p (bit-or (.-O_RDONLY (.-constants fs))
                                     (.-O_NOFOLLOW (.-constants fs))))]
        (try
          (let [st (.fstatSync fs fd)]
            (when (or (not (.isFile st)) (not= 0 (bit-and (.-mode st) 63)))
              (throw (js/Error. "Device identity must be a private regular file (chmod 600).")))
            (try (checked-identity (js/JSON.parse (.readFileSync fs fd "utf8")))
                 (catch :default _ (throw (js/Error. "Device identity file is invalid or does not match its DID; restore your private backup.")))))
          (finally (.closeSync fs fd)))))))
(defn init! []
  (when (aget js/process.env "MURAKUMO_NODE_IDENTITY_FILE")
    (throw (js/Error. "Externally provisioned identity is managed by the installer; do not run node init.")))
  (if-let [id (identity)]
    (println "Identity already exists:" (.-did id))
    (let [kp (.generateKeyPairSync crypto "ed25519")
          pub (.export (.-publicKey kp) #js {:format "der" :type "spki"})
          raw (.subarray pub (- (.-length pub) 32))
          did (mint/did-key-from-raw-ed25519-pub raw)
          pem (.export (.-privateKey kp) #js {:format "pem" :type "pkcs8"})
          p (identity-path)]
      (.mkdirSync fs (.dirname path p) #js {:recursive true :mode 448})
      (.writeFileSync fs p (js/JSON.stringify #js {:did did :privateKey pem}) #js {:mode 384 :flag "wx"})
      (println "Device identity created:" did)
      (println "Private key stays on this PC. Next: murakumo node doctor --model <served-model-id>"))))
(defn utc [ms] (.replace (.toISOString (js/Date. ms)) #"\.\d{3}Z$" "Z"))
(defn mint!
  ([id base] (mint! id base []))
  ([id base resources] (mint! id base resources 3600000))
  ([id base resources ttl-ms]
   (mint/mint (.-did id)
              #(js/Promise.resolve (.sign crypto nil % (.-privateKey id)))
              {:domain (.-host (js/URL. base)) :aud base
               :nonce (.randomUUID crypto) :iat (utc (js/Date.now))
               :exp (utc (+ (js/Date.now) ttl-ms))
               :resources resources})))
(defn fail! [message] (println message) (set! (.-exitCode js/process) 1))
(defn options [args]
  (let [idle-only? (some #{"--idle-only"} args)
        args (vec (remove #{"--idle-only"} args))]
  (when (or (odd? (count args))
            (some (fn [[k v]] (or (not (contains? #{"--model" "--name" "--local-url" "--base" "--authn" "--trust-tier"} k))
                                 (str/starts-with? v "--"))) (partition 2 args)))
    (throw (js/Error. "Unknown option or missing value. Use murakumo node --help.")))
  (assoc (worker/parse-args args) :idle-only (boolean idle-only?))))
(defn control-base [value]
  (let [base (str/replace (or value "https://api.murakumo.cloud") #"/+$" "")
        u (js/URL. base)]
    (when-not (or (= "https:" (.-protocol u))
                  (and (= "http:" (.-protocol u))
                       (contains? #{"localhost" "127.0.0.1" "[::1]"} (.-hostname u))))
      (throw (js/Error. "The control plane must use HTTPS (HTTP is allowed only on loopback).")))
    (when (or (seq (.-username u)) (seq (.-password u))
              (not= "/" (.-pathname u))
              (seq (.-search u)) (seq (.-hash u)))
      (throw (js/Error. "The control plane base must contain only a scheme and host.")))
    base))
(defn- onboard-dir [] (or (aget js/process.env "MURAKUMO_ONBOARD_DIR") onboard-state/default-state-dir))
(defn claim-once! [args]
  (when-not (or (empty? args)
                (and (= 2 (count args)) (= "--site" (first args))))
      (throw (js/Error. "Use murakumo node claim-once [--site https://localhost:PORT].")))
  (let [site (control-base (or (second args) "https://murakumo.cloud"))
        _ (when-not (or (= site "https://murakumo.cloud")
                        (str/starts-with? site "https://127.0.0.1:")
                        (str/starts-with? site "https://localhost:")
                        (str/starts-with? site "http://127.0.0.1:")
                        (str/starts-with? site "http://localhost:"))
            (throw (js/Error. "Claim service must be murakumo.cloud or local loopback.")))
        id (identity)]
    (when-not id
      (throw (js/Error. "Device identity is missing; factory-provision this device first.")))
    (-> (claim/once! js/fetch #(js/Date.now) site id)
        (.then (fn [{:keys [outcome exit-code]}]
                 (println "Claim response:" (name outcome))
                 ;; the label secret and the onboarding key have done their job
                 (when (= :proved outcome)
                   (try (onboard-state/retire! (onboard-dir)) (catch :default _ nil)))
                 (when (not= 0 exit-code) (set! (.-exitCode js/process) exit-code)))))))
(defn- ask! [question]
  (js/Promise. (fn [resolve _]
                 (let [rl (.createInterface readline
                                            #js {:input js/process.stdin :output js/process.stdout})]
                   (.question rl question (fn [answer] (.close rl) (resolve answer)))))))
(defn- read-stdin! []
  (js/Promise. (fn [resolve _]
                 (let [chunks (atom "")]
                   (.setEncoding js/process.stdin "utf8")
                   (.on js/process.stdin "data" (fn [c] (swap! chunks str c)))
                   (.on js/process.stdin "end" (fn [] (resolve (str/replace @chunks #"\r?\n$" ""))))))))
(defn- wifi-share-options [args]
  (loop [[a & more] args opts {}]
    (cond
      (nil? a) opts
      (= a "--no-open") (recur more (assoc opts :no-open true))
      (= a "--passphrase-stdin") (recur more (assoc opts :passphrase-stdin true))
      (and (contains? #{"--ssid" "--security" "--label" "--port"} a)
           (seq more) (not (str/starts-with? (first more) "--")))
      (recur (rest more) (assoc opts (keyword (subs a 2)) (first more)))
      :else (throw (js/Error. "Use murakumo node wifi-share [--ssid NAME] [--security wpa2-personal|wpa3-personal|open] [--label PAYLOAD_OR_URL] [--passphrase-stdin] [--port N] [--no-open].")))))
(defn wifi-share! [args]
  (let [opts (wifi-share-options args)
        security (keyword (or (:security opts) "wpa2-personal"))
        port (js/parseInt (or (:port opts) "8765") 10)]
    (when-not (contains? #{:open :wpa2-personal :wpa3-personal} security)
      (throw (js/Error. "--security must be wpa2-personal, wpa3-personal or open.")))
    (when-not (<= 1024 port 65535) (throw (js/Error. "--port must be between 1024 and 65535.")))
    (-> (js/Promise.resolve (:ssid opts))
        (.then (fn [ssid]
                 (or ssid (wifi-share/current-ssid)
                     (let [saved (wifi-share/saved-networks)]
                       (when (seq saved)
                         (println "The OS hides the connected network name from this tool. Saved networks:")
                         (doseq [[i n] (map-indexed vector (take 15 saved))] (println (str "  " (inc i) ". " n)))
                         (-> (ask! "Number of the network to share: ")
                             (.then (fn [a] (nth saved (dec (js/parseInt a 10)) nil)))))))))
        (.then (fn [ssid]
                 (when-not (and (string? ssid) (seq ssid))
                   (throw (js/Error. "Could not determine the network. Pass --ssid NAME.")))
                 (-> (if (:label opts) (js/Promise.resolve (:label opts))
                         (ask! "Label from the box (the aiueos:1;… payload or its URL): "))
                     (.then (fn [label]
                              (let [parsed (wifi-share/parse-label label)]
                                (when (:error parsed)
                                  (throw (js/Error. "That label has no usable label secret (ls=…).")))
                                (-> (if (:passphrase-stdin opts) (read-stdin!)
                                        (do (println (str "Sharing \"" ssid "\". The OS may ask permission to read its passphrase."))
                                            (js/Promise.resolve (wifi-share/read-passphrase ssid))))
                                    (.then (fn [pass]
                                             (when (and (not= :open security)
                                                        (not (and (string? pass) (<= 8 (count pass) 63))))
                                               (throw (js/Error. "The passphrase could not be read (denied, not saved, or not 8-63 characters).")))
                                             (let [state (merge parsed {:ssid ssid :security security :passphrase pass
                                                                        :fingerprint-of onboard/device-fingerprint})
                                                   tok (wifi-share/token)]
                                               (wifi-share/serve! (assoc state :port port :token tok
                                                                         :ggwave (wifi-share/available-ggwave)))
                                               (let [url (str "http://localhost:" port "/?t=" tok)]
                                                 (println "Open (this PC only):" url)
                                                 (when-not (:no-open opts)
                                                   (try (.unref (.spawn child-process
                                                                        (if (= "darwin" (.platform os)) "open" "xdg-open")
                                                                        #js [url] #js {:stdio "ignore" :detached true}))
                                                        (catch :default _ nil)))))))))))))))))
(defn- split-command [text] (vec (remove str/blank? (str/split text #"\s+"))))
(defn- onboard-options [args]
  (loop [[a & more] args opts {}]
    (cond
      (nil? a) opts
      (contains? #{"--no-apply" "--no-reload"} a) (recur more (assoc opts (keyword (subs a 2)) true))
      (and (contains? #{"--state-dir" "--keyfile-dir" "--mode" "--ttl-minutes" "--max-attempts"
                        "--play-cmd" "--record-cmd" "--site"} a)
           (seq more))
      (recur (rest more) (assoc opts (keyword (subs a 2)) (first more)))
      :else (throw (js/Error. "Use murakumo node onboard [--state-dir DIR] [--keyfile-dir DIR] [--mode quiet|soft] [--ttl-minutes N] [--max-attempts N] [--play-cmd CMD] [--record-cmd CMD] [--site URL] [--no-apply] [--no-reload].")))))
(defn onboard! [args]
  (let [opts (onboard-options args)
        id (identity)
        mode (keyword (or (:mode opts) "quiet"))
        site (control-base (or (:site opts) "https://murakumo.cloud"))
        ttl-minutes (js/parseInt (or (:ttl-minutes opts) "15") 10)
        max-attempts (js/parseInt (or (:max-attempts opts) "5") 10)]
    (when-not id (throw (js/Error. "Device identity is missing; factory-provision this device first.")))
    (when-not (contains? #{:quiet :soft} mode) (throw (js/Error. "--mode must be quiet or soft.")))
    (when-not (and (<= 1 ttl-minutes 120) (<= 1 max-attempts 20))
      (throw (js/Error. "--ttl-minutes must be 1-120 and --max-attempts 1-20.")))
    (-> (onboard-device/run!
         {:state-dir (or (:state-dir opts) (onboard-dir))
          :keyfile-dir (or (:keyfile-dir opts) onboard-device/default-keyfile-dir)
          :did-fingerprint (onboard/device-fingerprint (.-did id))
          :mode mode :ttl-ms (* ttl-minutes 60000) :max-attempts max-attempts
          :play-cmd (if (:play-cmd opts) (split-command (:play-cmd opts)) onboard-audio/default-play-cmd)
          :record-cmd (if (:record-cmd opts) (split-command (:record-cmd opts)) onboard-audio/default-record-cmd)
          :apply? (not (:no-apply opts)) :reload? (not (:no-reload opts))
          :online? (fn [] (-> (js/fetch site #js {:method "HEAD" :signal (js/AbortSignal.timeout 5000)})
                              (.then (fn [_] true)) (.catch (fn [_] false))))
          :log (fn [m] (println "[onboard]" m))})
        (.then (fn [{:keys [outcome reason]}]
                 (println "Onboarding:" (name outcome) (when reason (str "(" (name reason) ")")))
                 (when (= :closed outcome) (set! (.-exitCode js/process) 4)))))))
(defn- state-dir [] (or (aget js/process.env "MURAKUMO_STATE_DIR") "/var/lib/murakumo"))
(defn- write-report-status!
  "Leave the last heartbeat result where the console can read it. Best effort and non-secret: an outcome
  word and a time. A box where this directory is not writable simply shows `none yet`."
  [outcome]
  (try
    (let [p (.join path (state-dir) "report-status.json")
          tmp (str p ".tmp")]
      (.writeFileSync fs tmp (js/JSON.stringify #js {:outcome (name outcome) :at-ms (js/Date.now)}) #js {:mode 420})
      (.renameSync fs tmp p))
    (catch :default _ nil)))
(defn- report-options [args]
  (loop [[a & more] args opts {}]
    (cond
      (nil? a) opts
      (= a "--once") (recur more (assoc opts :once true))
      (and (contains? #{"--site" "--interval"} a) (seq more) (not (str/starts-with? (first more) "--")))
      (recur (rest more) (assoc opts (keyword (subs a 2)) (first more)))
      :else (throw (js/Error. "Use murakumo node report [--site https://murakumo.cloud] [--once | --interval SECONDS].")))))
(defn report! [args]
  (let [opts (report-options args)
        site (control-base (or (:site opts) "https://murakumo.cloud"))
        id (identity)
        interval (some-> (:interval opts) (js/parseInt 10))]
    (when-not (or (= site "https://murakumo.cloud")
                  (str/starts-with? site "https://127.0.0.1:") (str/starts-with? site "https://localhost:")
                  (str/starts-with? site "http://127.0.0.1:") (str/starts-with? site "http://localhost:"))
      (throw (js/Error. "The console must be murakumo.cloud or local loopback.")))
    (when-not id
      (throw (js/Error. "Device identity is missing; factory-provision this device first.")))
    (when (and interval (not (<= 10 interval 3600)))
      (throw (js/Error. "--interval must be 10 to 3600 seconds.")))
    (when (and interval (:once opts)) (throw (js/Error. "Use --once or --interval, not both.")))
    (let [send! #(report/once! js/fetch (fn [] (js/Date.now)) site id (report/collect-metrics))]
      (if-not interval
        (-> (send!)
            (.then (fn [{:keys [outcome exit-code]}]
                     (println "Heartbeat:" (name outcome))
                     (write-report-status! outcome)
                     (when (not= 0 exit-code) (set! (.-exitCode js/process) exit-code)))))
        ;; A loop for a box without a timer. It says something only when the answer changes, so a
        ;; healthy box is quiet and a box that has not been claimed yet does not fill a log.
        (let [last-outcome (atom nil)
              tick (fn [] (-> (send!)
                              (.then (fn [{:keys [outcome]}]
                                       (write-report-status! outcome)
                                       (when (not= outcome @last-outcome)
                                         (reset! last-outcome outcome)
                                         (println "Heartbeat:" (name outcome)))))))]
          (tick)
          (js/setInterval tick (* 1000 interval))
          (js/Promise. (fn [_ _] nil)))))))
(defn- console-options [args]
  (loop [[a & more] args opts {}]
    (cond
      (nil? a) opts
      (= a "--once") (recur more (assoc opts :once true))
      (and (contains? #{"--state-dir" "--site" "--interval" "--public-url" "--rows"} a) (seq more) (not (str/starts-with? (first more) "--")))
      (recur (rest more) (assoc opts (keyword (subs a 2)) (first more)))
      :else (throw (js/Error. "Use murakumo node console [--state-dir DIR] [--site URL] [--public-url URL] [--rows N] [--interval SECONDS] [--once].")))))
(defn console! [args]
  (let [opts (console-options args)
        site (control-base (or (:site opts) "https://murakumo.cloud"))
        id (identity)
        interval (js/parseInt (or (:interval opts) "3") 10)
        declared-rows (some-> (:rows opts) (js/parseInt 10))
        public (when-let [u (:public-url opts)]
                (let [parsed (try (js/URL. u) (catch :default _ nil))]
                  (when-not (and parsed (contains? #{"https:" "http:"} (.-protocol parsed)) (= "/" (.-pathname parsed))
                                 (empty? (.-search parsed)) (empty? (.-hash parsed)))
                    (throw (js/Error. "--public-url must be an http(s) origin with no path, query or fragment.")))
                  (.-origin parsed)))
        base {:state-dir (or (:state-dir opts) (state-dir)) :site site :public-url public :did (.-did id)
              :fp (onboard/device-fingerprint (.-did id)) :qr-fn node-console-qr/qr-lines}]
    (when-not id (throw (js/Error. "Device identity is missing; factory-provision this device first.")))
    (when-not (<= 1 interval 60) (throw (js/Error. "--interval must be 1 to 60 seconds.")))
    (when (and (:rows opts) (not (<= 10 declared-rows 200))) (throw (js/Error. "--rows must be 10 to 200.")))
    (if (:once opts)
      ;; one plain frame: for a log, a pipe, or a test. No cursor codes.
      (-> (node-console/gather! (assoc base :width 80))
          (.then (fn [st] (println (str/join "\n" (node-console/screen st))))))
      (let [ticks (atom 0)
            draw! (fn []
                    (let [n (swap! ticks inc)
                          ;; A serial console cannot tell us its height, so an operator may declare it; otherwise
                          ;; the terminal's, otherwise the smallest common one.
                          rows (or declared-rows
                                   (let [r (.-rows js/process.stdout)] (when (and (number? r) (pos? r)) r))
                                   24)
                          ;; flip pages about every 8 s when the screen is too short for both
                          page (if (even? (quot n (max 1 (js/Math.round (/ 8 interval))))) :status :qr)]
                      (-> (node-console/gather! (assoc base :width (or (.-columns js/process.stdout) 80)))
                          (.then (fn [st]
                                   (.write js/process.stdout
                                           (node-console/frame (node-console/screen (assoc st :height rows :page page))))))
                          (.catch (fn [_] nil)))))
            restore! (fn [] (.write js/process.stdout "\u001b[?25h"))]
        ;; hide the cursor for a steady picture; always give it back
        (.write js/process.stdout "\u001b[?25l\u001b[2J")
        (.on js/process "SIGINT" (fn [] (restore!) (.exit js/process 0)))
        (.on js/process "SIGTERM" (fn [] (restore!) (.exit js/process 0)))
        (draw!)
        (js/setInterval draw! (* 1000 interval))
        (js/Promise. (fn [_ _] nil))))))
(defn- fetch-node-grant! [id authn-base]
  (-> (mint! id authn-base ["murakumo://node-token"] 240000)
      (.then (fn [proof]
               (js/fetch (str authn-base "/v1/murakumo/node-token")
                         #js {:method "POST"
                              :headers #js {"content-type" "application/json"}
                              :body (js/JSON.stringify #js {:cacao_b64 (:cacao-b64 proof)})
                              :signal (js/AbortSignal.timeout 30000)})))
      (.then (fn [response]
               (-> (.json response)
                   (.then (fn [body]
                            (let [token (.-token body)
                                  expires-at (js/Date.parse (.-expiresAt body))]
                              (if (and (= 201 (.-status response))
                                       (string? token)
                                       (re-matches #"[A-Za-z0-9_-]{80,8192}" token)
                                       (= "Biscuit" (.-tokenType body))
                                       (= (.-did id) (.-holder body))
                                       (number? expires-at)
                                       (> expires-at (+ (js/Date.now) 60000)))
                                {:token token :expires-at expires-at}
                                (throw (js/Error. (str "Node authorization refused (HTTP "
                                                        (.-status response) ")."))))))))))))
(defn- qualification-post! [base token path body]
  (-> (js/fetch (str base path)
                #js {:method "POST"
                     :headers #js {"content-type" "application/json"
                                   "authorization" (str "Biscuit " token)}
                     :body (js/JSON.stringify
                            (clj->js body :keyword-fn
                                     (fn [k] (if-let [ns (namespace k)]
                                               (str ns "/" (name k)) (name k)))))
                     :signal (js/AbortSignal.timeout 30000)})
      (.then (fn [response]
               (-> (.json response)
                   (.then (fn [body]
                            {:status (.-status response)
                             :body (js->clj body :keywordize-keys true)})))))))

(defn- qualification-answer! [local local-token model item]
  (let [prompt (:prompt item)
        limit (:max-tokens item)]
    (when-not (and (string? prompt) (integer? limit) (<= 1 limit 128))
      (throw (js/Error. "The qualification challenge is malformed.")))
    (-> (worker/run-completion-with-fetch! js/fetch local local-token model prompt limit)
        (.then (fn [outcome]
                 (when-not (:ok outcome)
                   (throw (js/Error. "The local model did not complete a qualification item.")))
                 (let [usage (get-in outcome [:response :usage])]
                   (cond-> {:item/id (:id item)
                            :answer/text (:text outcome)
                            :answer/ms (:ms outcome)}
                     (integer? (:prompt_tokens usage))
                     (assoc :answer/prompt-tokens (:prompt_tokens usage))
                     (integer? (:completion_tokens usage))
                     (assoc :answer/generated-tokens (:completion_tokens usage)))))))))

(defn- qualify! [id base token local local-token model node-name]
  (-> (qualification-post! base token "/infer/qualification/challenge"
                           {:node/name node-name :node/did (.-did id) :model model})
      (.then (fn [{:keys [status body]}]
               (when-not (= 201 status)
                 (throw (js/Error. (str "Qualification challenge refused (HTTP " status
                                       "). Run node check before qualify."))))
               (let [qid (:id body)
                     items (:items body)]
                 (when-not (and (string? qid) (= 5 (count items)))
                   (throw (js/Error. "The qualification challenge is incomplete.")))
                 (-> (reduce (fn [answers item]
                               (.then answers
                                      (fn [rows]
                                        (-> (qualification-answer! local local-token model item)
                                            (.then #(conj rows %))))))
                             (js/Promise.resolve []) items)
                     (.then (fn [answers]
                              (qualification-post! base token "/infer/qualification/result"
                                                   {:qualification/id qid :did (.-did id)
                                                    :answers answers})))))))
      (.then (fn [{:keys [status body]}]
               (if (and (= 200 status) (= "accepted" (:verdict body))
                        (contains? #{"accepted" :accepted}
                                   (get-in body [:node :admission])))
                 (println "Community qualification accepted. This model may receive eligible public jobs.")
                 (do (println "Community qualification was not accepted (HTTP" status ").")
                     (when-let [failed (get-in body [:evidence :failed])]
                       (println "Failed items:" (pr-str failed)))
                     (set! (.-exitCode js/process) 1)))))))
(defn payout-options [args command]
  (let [allowed (if (= command "earnings") #{"--base"}
                    #{"--base" "--credits" "--to" "--owner-token-file"})]
    (when (or (odd? (count args))
              (some (fn [[k v]]
                      (or (not (contains? allowed k)) (str/starts-with? v "--")))
                    (partition 2 args)))
      (throw (js/Error. "Unknown payout option or missing value.")))
    (worker/parse-args args)))
(defn- owner-payout-token [file]
  (when-not (and (string? file) (.isAbsolute path file))
    (throw (js/Error. "--owner-token-file must be an absolute path to a private file.")))
  (let [fd (.openSync fs file (bit-or (.-O_RDONLY (.-constants fs))
                                  (.-O_NOFOLLOW (.-constants fs))))]
    (try
      (let [st (.fstatSync fs fd)
            token (str/trim (.readFileSync fs fd "utf8"))]
        (when-not (and (.isFile st) (= 0 (bit-and (.-mode st) 63))
                       (re-matches #"mk1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+" token))
          (throw (js/Error. "Owner authorization file must be private (chmod 600) and contain a valid token.")))
        token)
      (finally (.closeSync fs fd)))))
(defn payout-command! [command args]
  (let [opts (payout-options args command)
        base (control-base (:base opts))
        id (identity)]
    (when-not id
      (throw (js/Error. "Run murakumo node init or configure MURAKUMO_NODE_IDENTITY_FILE first.")))
    (if (= command "earnings")
      ;; What a machine earned is shown to that machine, so the request is signed.
      (-> (mint! id base)
          (.then (fn [session]
                   (js/fetch (str base "/infer/payout?did="
                                  (js/encodeURIComponent (.-did id)))
                             #js {:headers #js {"authorization" (str "CACAO " (:cacao-b64 session))}
                                  :signal (js/AbortSignal.timeout 30000)})))
          (.then (fn [response]
                   (if (.-ok response)
                     (-> (.json response)
                         (.then (fn [body]
                                  (let [account (.-account body)
                                        policy (.-policy body)]
                                    (println "Device DID:" (.-did id))
                                    (println "Earned credits:" (aget account "earned"))
                                    (println "Payable credits:" (aget account "payable"))
                                    (println "Minimum request:" (aget policy "minimum-credits"))))))
                     (fail! (str "Earnings lookup refused (HTTP " (.-status response) ")."))))))
      (let [credits-text (:credits opts)
            credits (when (and (string? credits-text)
                               (re-matches #"[1-9][0-9]*" credits-text))
                      (js/Number credits-text))
            to (:to opts)
            owner-token (owner-payout-token (:owner-token-file opts))]
        (when-not (and (js/Number.isSafeInteger credits) (pos? credits))
          (throw (js/Error. "--credits must be a positive whole number of credits.")))
        (when-not (and (string? to) (re-matches #"0x[0-9a-fA-F]{40}" to))
          (throw (js/Error. "--to must be a 20-byte 0x-prefixed EVM address.")))
        (-> (mint! id base [(str "murakumo:payout?to=" to
                                 "&credits=" credits)])
            (.then (fn [session]
                     (js/fetch (str base "/infer/payout/request")
                               #js {:method "POST"
                                    :headers #js {"content-type" "application/json"
                                                  "authorization" (str "CACAO " (:cacao-b64 session))
                                                  "x-murakumo-owner-payout" owner-token}
                                    :body (js/JSON.stringify
                                           #js {:did (.-did id) :credits credits :to to})
                                    :signal (js/AbortSignal.timeout 30000)})))
            (.then (fn [response]
                     (-> (.json response)
                         (.then (fn [body]
                                  (if (= 201 (.-status response))
                                    (do (println "Payout request:" (or (aget body "payout-id") "submitted"))
                                        (println "Awaiting operator approval; no transfer has occurred."))
                                    (fail! (str "Payout request refused (HTTP "
                                                (.-status response) "): "
                                                (or (.-error body) "unknown"))))))))))))))
(defn run! [command opts]
  (let [base (control-base (:base opts))
        local (str/replace (or (:local-url opts) "http://127.0.0.1:11434/v1") #"/+$" "")
        model (:model opts)
        id (identity)
        env {"MURAKUMO_INFER_LOCAL_TOKEN" (aget js/process.env "MURAKUMO_INFER_LOCAL_TOKEN")
             "VLLM_API_KEY" (aget js/process.env "VLLM_API_KEY")
             "MURAKUMO_NODE_CACAO" (aget js/process.env "MURAKUMO_NODE_CACAO")
             "MURAKUMO_SERVICE_TOKEN" (aget js/process.env "MURAKUMO_SERVICE_TOKEN")}
        auth (worker/control-auth opts env)]
    (when-not (and (string? model) (not (str/blank? model)))
      (throw (js/Error. "Specify --model exactly as returned by the local /v1/models endpoint.")))
    (-> (worker/probe-readiness-with-fetch! js/fetch local (worker/local-auth-token opts env) model)
        (.then (fn [probe]
                 (println "Local model:" (if (:ready? probe) "ready" "not ready") "(HTTP" (:status probe) ")")
                 (println "Device authentication:" (if (or auth id) "configured" "missing; run murakumo node init"))
                 (cond
                   (not (:ready? probe)) (fail! "Start the local model server and use its exact model ID before joining.")
                   (not (or auth id)) (fail! "Run murakumo node init, then repeat this command.")
                   (= command "doctor") (println "Preflight passed. No registration or inference was performed.")
                   (= command "qualify")
                   (if-not id
                     (fail! "Community qualification requires this device's private identity.")
                     (let [authn-base (control-base (or (:authn opts)
                                                        (aget js/process.env "MURAKUMO_AUTHN_BASE")
                                                        "https://auth.murakumo.cloud"))
                           node-name (or (:name opts) (some-> (.hostname os) (str/split #"\.") first)
                                         "murakumo-node")]
                       (when-not (worker/valid-node-name? node-name)
                         (throw (js/Error. "The node name is invalid.")))
                       (-> (fetch-node-grant! id authn-base)
                           (.then (fn [grant]
                                    (qualify! id base (:token grant) local
                                              (worker/local-auth-token opts env) model node-name))))))
                   :else
                   (let [opts (assoc opts :base base :local-url local :check (= command "check"))]
                     (if auth
                       (worker/-main opts)
                       (let [authn-base (control-base (or (:authn opts)
                                                          (aget js/process.env "MURAKUMO_AUTHN_BASE")
                                                          "https://auth.murakumo.cloud"))]
                         (-> (fetch-node-grant! id authn-base)
                             (.then (fn [grant]
                                      (let [current (atom grant)
                                            credential (fn []
                                                         (let [{:keys [token expires-at]} @current]
                                                           (when-not (and token
                                                                          (> expires-at (+ (js/Date.now) 30000)))
                                                             (throw (js/Error. "Node authorization expired.")))
                                                           token))]
                                        (when (= command "join")
                                          (.unref (js/setInterval
                                                   #(when (< (:expires-at @current)
                                                             (+ (js/Date.now) 300000))
                                                      (-> (fetch-node-grant! id authn-base)
                                                          (.then (fn [next-grant]
                                                                   (reset! current next-grant)))
                                                          (.catch (fn [_]
                                                                    (println "Device authorization renewal failed.")))))
                                                   60000)))
                                        (worker/-main (assoc opts :did (.-did id)
                                                             :biscuit credential)))))))))))))))

(let [;; kbb passes the script's own args as *command-line-args* (process.argv
      ;; still holds kbb's --classpath and the script path); the bundled release
      ;; (`node node.mjs …`) has none, and its args start at argv[2].
      argv (vec (or (seq *command-line-args*) (array-seq (.slice js/process.argv 2))))
      [prefix command & args] argv]
  (try
    (cond
      (or (nil? prefix) (= prefix "--help")) (help)
      (= prefix "up") (resident/run-command "serve" ["--config" command])
      (= prefix "jobs") (-> (jobs-cli/run-command command args) (.catch #(fail! (.-message %))))
      (contains? #{"status" "drain" "resume"} prefix)
      (let [file (first args)
            _ (when-not (and (= command "--config") file (= 1 (count args)))
                (throw (js/Error. "status|drain|resume --config CONFIG.json")))
            config (js->clj (js/JSON.parse (.readFileSync fs file "utf8")) :keywordize-keys true)]
        (if (= prefix "status")
          (let [token (resident/private-token (:token-file config))]
            (-> (jobs/request! (str "http://" (:bind config "127.0.0.1") ":" (:port config 8796) "/health") token "GET" nil 5000)
                (.then #(println (topology/encoded %)))
                (.catch #(fail! "Resident health unavailable"))))
          (let [file (:drain-file config)]
            (when-not (and file (.isAbsolute path file)) (throw (js/Error. "declare an absolute drain-file in the resident config")))
            (if (= prefix "drain") (.writeFileSync fs file "draining\n" #js {:mode 384})
                (when (.existsSync fs file) (.unlinkSync fs file)))
            (println prefix "requested for" (:node config)))))
      ;; `bench` is measured-only and never enrols: it dispatches into its own
      ;; namespace so a bench run cannot reach the node's identity or the
      ;; control plane. Its exit code is the command's, not this dispatcher's.
      (= prefix "bench")
      (let [code (bench/run-command command args)]
        (when (not= 0 code) (set! (.-exitCode js/process) code))
        (when (nil? command) (set! (.-exitCode js/process) 1)))
      ;; `fleet` is read-only: it ssh-reads each node and never enrols or writes.
      (= prefix "fleet")
      (-> (if (= command "health") (fleet-health/run args) (fleet-ps/run-command command args))
          (.then (fn [code] (when (not= 0 code) (set! (.-exitCode js/process) code)))))
      ;; `spec` is the fleet intent (ADR-2610071730 P1): read-only — it drafts,
      ;; validates, plans and diffs; signing stays `murakumo topology sign`.
      ;; kubectl-shaped fleet control (ADR-2610071730 P4); only `apply` writes
      (contains? #{"get" "describe" "diff" "cordon" "uncordon" "apply" "rollout"} prefix)
      (-> (ctl/run (cons prefix (cons command args)))
          (.then (fn [code] (when (and (number? code) (not= 0 code)) (set! (.-exitCode js/process) code)))))
      (= prefix "spec")
      (-> (spec-cli/run (cons command args))
          (.then (fn [code] (when (not= 0 code) (set! (.-exitCode js/process) code)))))
      ;; `health` probes and assesses the fleet; its one write is a guarded mesh
      ;; restart behind --apply, and it has no path to the node identity either.
      (= prefix "health")
      (let [code (health/run-command command args)]
        (when (and (number? code) (not= 0 code)) (set! (.-exitCode js/process) code)))
      (and (= prefix "resident") (= command "serve-qa")) (qa/run-command args)
      (= prefix "resident") (resident/run-command command args)
      (= prefix "gateway") (gateway/run-command command args)
      (= prefix "topology") (topology/run-command command args)
      (= command "--help") (help)
      (not= prefix "node") (fail! "Use: murakumo node, bench, fleet, spec, get, describe, diff, apply, rollout or health --help")
      (= command "init") (init!)
      (= command "claim-once")
      (-> (claim-once! args)
          (.catch (fn [_] (fail! "Claim response failed. Check the site, device identity and network."))))
      (= command "console")
      (-> (console! args)
          (.catch (fn [e] (fail! (.-message e)))))
      (= command "report")
      (-> (report! args)
          (.catch (fn [e] (fail! (.-message e)))))
      (= command "onboard")
      (-> (onboard! args)
          (.catch (fn [e] (fail! (.-message e)))))
      (= command "wifi-share")
      (-> (wifi-share! args)
          (.catch (fn [e] (fail! (.-message e)))))
      (contains? #{"earnings" "payout"} command)
      (-> (payout-command! command args)
          (.catch (fn [_] (fail! "Payout operation failed. Check the network, device identity and request; no credentials are printed."))))
      (contains? #{"doctor" "check" "qualify" "join"} command)
      (-> (run! command (options args))
          (.catch (fn [error]
                    (fail! (if (= command "qualify")
                             (str "Community qualification failed: " (.-message error))
                             "Node operation failed. Check the local server, network and device identity; no credentials are printed.")))))
      :else (fail! "Unknown command. Use: murakumo node --help"))
    (catch :default e (fail! (.-message e)))))
