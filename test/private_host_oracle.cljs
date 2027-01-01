;; The one address check (`murakumo.web/check-url` for a URL, `private-address?`
;; for a resolved address) and the worker that asks it at every hop, on a shared
;; list of hosts. Oracle run on the runtime of the fleet's workers, outside the
;; native route:
;;
;;     KBB_NO_STDLIB=1 kbb --backend sci --config /dev/null test/private_host_oracle.cljs
;;
;; kotoba.lang.text and murakumo.canonical are replaced by small stand-ins, so
;; this needs no dependency.
(ns private-host-oracle
  (:require [clojure.string :as str]
            ["node:fs" :as fs]
            [nbb.core :as nbb]
            [promesa.core :as p]))

(defn- read-file [path] (fs/readFileSync path "utf8"))

(def hosts
  (js->clj (js/JSON.parse (read-file "test/fixtures/private-hosts.json")) :keywordize-keys true))
;; This plane also keeps out documentation addresses.
(def documentation #{"[2001:db8::1]"})
(def refused (concat (:private hosts) (:translated hosts) documentation))
(def public (remove documentation (:public hosts)))

(def failures (atom 0))
(defn- check! [label ok?]
  (when-not ok? (swap! failures inc) (println "FAIL" label)))

(def stand-ins
  "(ns kotoba.lang.text (:refer-clojure :exclude [replace]) (:require [clojure.string :as s]))
   (def lower s/lower-case) (def trim s/trim) (def join s/join) (def split s/split) (def replace s/replace)
   (def starts-with? s/starts-with?) (def ends-with? s/ends-with?) (def includes? s/includes?)
   (def blank? s/blank?) (def index-of s/index-of)
   (ns murakumo.canonical)
   (defn string [x] (pr-str x))")

(def program
  (str stand-ins "\n"
       (str/join "\n" (map #(read-file (str "src/murakumo/" %)) ["web.cljk" "web/url.cljk" "web/worker.cljk"]))
       "\n(ns user)\n[murakumo.web/check-url murakumo.web/private-address? murakumo.web.worker/fetch!]"))

(defn- env
  "A worker whose names resolve to ADDRESSES and whose web is PAGES."
  [addresses pages asked]
  {:resolve! (fn [_] addresses)
   :http-get! (fn [{:keys [url]}]
                (swap! asked conj url)
                (get pages url {:status 200 :headers {} :body (js/Uint8Array. #js [111 107])}))
   :put! (fn [_ _] true) :sign! (fn [_] "s") :now-ms (fn [] 1) :node-did "did:key:test"})

(defn- check-all! [[check-url private-address? fetch!]]
  (doseq [h refused scheme ["http" "https"]]
    (check! (str "check-url lets " h " pass") (:refused (check-url (str scheme "://" h "/")))))
  (doseq [h public]
    (check! (str "check-url refuses " h) (:ok (check-url (str "https://" h "/")))))
  (doseq [h refused :when (re-find #"^[0-9]+(\.[0-9]+){3}$|:" h)
          :let [address (str/replace h #"^\[|\]$" "")
                asked (atom [])]]
    (check! (str "private-address? lets " address " pass") (private-address? address))
    (check! (str "a name may lead to " address)
            (:refused (fetch! (env ["8.8.8.8" address] {} asked) {:job-id "j" :url "https://example.com/"})))
    (check! (str "asked before refusing " address) (= [] @asked)))
  ;; Each new address of a redirect is checked too.
  (doseq [h refused
          :let [start "https://example.com/" asked (atom [])
                pages {start {:status 302 :headers {"location" (str "http://" h "/x")} :body nil}}]]
    (check! (str "a redirect may lead to " h)
            (:refused (fetch! (env ["8.8.8.8"] pages asked) {:job-id "j" :url start})))
    (check! (str "asked " h " after a redirect") (= [start] @asked)))
  (let [asked (atom []) start "https://example.com/" next-url "https://api.github.com/x"]
    (check! "a public redirect is followed"
            (:ok (fetch! (env ["8.8.8.8"] {start {:status 302 :headers {"location" next-url} :body nil}} asked)
                         {:job-id "j" :url start})))
    (check! "both public hops are asked" (= [start next-url] @asked))))

(defn- finish! []
  (println (if (zero? @failures) "private-host: ok" (str "private-host: " @failures " failed")))
  (js/process.exit (min 1 @failures)))

(-> (nbb/load-string program)
    (p/then check-all!)
    (p/then finish!)
    (p/catch (fn [e] (println "FAIL" (ex-message e)) (js/process.exit 1))))
