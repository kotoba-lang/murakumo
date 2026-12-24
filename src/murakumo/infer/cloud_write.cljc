(ns murakumo.infer.cloud-write
  "The authorization of a write this repository sends to cloud-murakumo.

  `murakumo.secret/resolve-secret` answers nil for a secret that is unset, blank or
  unreadable. A caller that adds the Authorization header only when it has a value
  then sends the write anyway, without credentials (AWAI-4197, S2-2). Here a missing
  secret means there is no write: `send-with-bearer!` never calls `send!`."
  (:require [kotoba.lang.text :as str]))

(defn send-with-bearer!
  "Call `(send! \"Bearer …\")` when `token` is a usable secret, and return
  {:sent true :result …}. Otherwise send nothing and return
  {:sent false :reason :token-not-configured}."
  [token send!]
  (if (and (string? token) (not (str/blank? token)))
    {:sent true :result (send! (str "Bearer " token))}
    {:sent false :reason :token-not-configured}))
