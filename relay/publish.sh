#!/bin/bash
# Publishes the relay bundle to the 'data' branch (one force-pushed commit: kalshi.json + t/<TICKER>.json) only when something moved,
# then announces the commit SHA on ntfy. Polls the local relay every 12s; see should_push.js for what counts as a move (plus a 5-minute heartbeat).
TOPIC=kgd-jeff-ec3fa90b2650
R=/workspace/kalshi-gameday/relay
D=/workspace/kalshi-gameday/datapub
cd $D
while true; do
  if curl -s -m 10 localhost:8787/bundle > $R/bundle.tmp && grep -q '"ok":true' $R/bundle.tmp; then
    if WHY=$(node $R/should_push.js $R/bundle.tmp $R/last_pushed.json 2>>$R/publish.err); then
      TS=$(node $R/write_bundle.js $R/bundle.tmp $D 2>>$R/publish.err)
      git add -A kalshi.json t && git commit -q --amend -m "snapshot $TS" && if timeout 25 git push -q -f origin data 2>>$R/publish.err; then
        mv $R/last_pushed.json.pending $R/last_pushed.json
        SHA=$(git rev-parse HEAD)
        curl -s -m 8 -d "{\"sha\":\"$SHA\",\"ts\":$TS}" https://ntfy.sh/$TOPIC > /dev/null
        echo "$(date '+%H:%M:%S') pushed ($WHY)" >> $R/publish.log
      fi
    fi
  fi
  sleep 12
done
