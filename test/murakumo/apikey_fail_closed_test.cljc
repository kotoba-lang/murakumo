(ns murakumo.apikey-fail-closed-test
  "AWAI-4197: an API key cannot carry claims its issuer did not set, cannot live
  without an expiry, and cannot open every scope by default. Offline:

      kbb --backend sci scripts/run-task.cljk test-apikey-fail-closed"
  (:require #?(:clj [kotoba.test :refer [deftest is testing run-tests]]
               :cljs [cljs.test :refer [deftest is testing run-tests]])
            #?@(:cljs [["node:crypto" :as node-crypto]])
            [murakumo.apikey :as apikey]
            [murakumo.infer.cloud-write :as cloud-write]))

(def secret "test-secret-not-a-real-key")
(def now 1700000000)
(def issue #(apikey/issue (merge {:secret secret :scope "chat" :now now} %)))
(def inspect #(apikey/inspect {:secret secret :token % :now now}))

#?(:cljs
   (defn signed
     "A correctly signed token over a payload apikey itself would not write."
     [payload]
     (let [head (str "mk1." (.toString (.from js/Buffer payload "utf8") "base64url"))]
       (str head "." (-> (node-crypto/createHmac "sha256" secret) (.update head "utf8") (.digest "base64url"))))))

(deftest claims-cannot-be-injected
  (testing "a label that would need JSON escaping is refused"
    (doseq [s ["a\"b" "a\\b" "a\nb" "a b" "" " " "\u3042"]]
      (is (false? (:ok (issue {:sub s}))) (pr-str s))
      (is (false? (:ok (issue {:scope s}))) (pr-str s))))
  (testing "and the encoder escapes on its own, so a claim stays one string"
    (let [sub "x\",\"scope\":\"all"
          r (inspect (apikey/sign secret {:sub sub :scope "chat" :iat now :exp (+ now 60)}))]
      (is (:valid r))
      (is (= sub (:sub r)))
      (is (= "chat" (:scope r)))))
  (testing "ordinary labels still work"
    (doseq [s ["laptop" "isekai-pages" "did:key:z6Mk" "ci@host" "a/b.c"]]
      (is (= s (:sub (inspect (:token (issue {:sub s})))))))))

#?(:cljs
   (deftest a-token-without-a-usable-expiry-is-refused
     (doseq [p ["{\"sub\":\"a\",\"scope\":\"chat\",\"iat\":1}"
                "{\"sub\":\"a\",\"scope\":\"chat\",\"exp\":null}"
                "{\"sub\":\"a\",\"scope\":\"chat\",\"exp\":\"9999999999\"}"
                "{\"sub\":\"a\",\"scope\":\"chat\",\"exp\":0}"
                "{\"sub\":\"a\",\"scope\":\"chat\",\"exp\":1e400}"
                "{\"scope\":\"chat\",\"exp\":9999999999}"
                "{\"sub\":\"a\",\"scope\":[\"all\"],\"exp\":9999999999}"
                "[]" "null" "not json"]]
       (is (false? (:valid (inspect (signed p)))) p))
     (is (:valid (inspect (signed "{\"exp\":9999999999,\"scope\":\"chat\",\"sub\":\"a\"}"))) "control")))

(deftest signatures
  (let [t (:token (issue {:sub "a"}))
        last-char (subs t (dec (count t)))
        other (if (= "A" last-char) "B" "A")]
    (is (:valid (inspect t)))
    (is (false? (:valid (inspect (str (subs t 0 (dec (count t))) other)))) "same length, wrong")
    (is (false? (:valid (inspect (subs t 0 (dec (count t)))))) "shorter")
    (is (false? (:valid (inspect (str t "A")))) "longer")
    (is (false? (:valid (inspect (str (subs t 0 (- (count t) 43)))))) "empty")))

(deftest scope-and-lifetime
  (is (false? (:ok (issue {:scope nil}))) "no scope is not every scope")
  (is (true? (:ok (issue {:scope "all"}))) "all, asked for by name")
  (is (false? (:ok (issue {:scope "all" :ttl (inc apikey/max-ttl-all)}))))
  (is (true? (:ok (issue {:ttl apikey/max-ttl}))))
  (is (false? (:ok (issue {:ttl (inc apikey/max-ttl)}))))
  (is (<= apikey/max-ttl (* 7 24 60 60)))
  (doseq [ttl [0 -1 1.5 "60"]] (is (false? (:ok (issue {:ttl ttl}))) (pr-str ttl))))

(deftest a-missing-secret-sends-no-write
  (doseq [s ["" "   " nil]]
    (is (false? (:ok (issue {:secret s}))))
    (is (false? (:valid (apikey/inspect {:secret s :token (:token (issue {})) :now now}))))
    (let [calls (atom 0)]
      (is (= {:sent false :reason :token-not-configured}
             (cloud-write/send-with-bearer! s (fn [_] (swap! calls inc)))))
      (is (zero? @calls))))
  (is (= {:sent true :result "Bearer t"} (cloud-write/send-with-bearer! "t" identity))))

#?(:cljs
   (do
     (defmethod cljs.test/report [:cljs.test/default :end-run-tests] [m]
       (when-not (cljs.test/successful? m) (set! (.-exitCode js/process) 1)))
     (run-tests)))
