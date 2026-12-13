#!/bin/bash
# Publishes the latest Kalshi snapshot to the 'data' branch (one force-pushed commit), then announces the commit SHA on ntfy.
# Browsers then read raw.githubusercontent.com/<repo>/<sha>/kalshi.json (a unique URL each time, so never cached stale).
TOPIC=kgd-jeff-ec3fa90b2650
cd /workspace/kalshi-gameday/datapub
while true; do
  if curl -s -m 10 localhost:8787/kalshi > kalshi.tmp && grep -q '"ok":true' kalshi.tmp; then
    mv kalshi.tmp kalshi.json
    TS=$(grep -o '"ts":[0-9]*' kalshi.json | head -1 | cut -d: -f2)
    git add kalshi.json && git commit -q --amend -m "snapshot $TS" && if git push -q -f origin data 2>>../relay/publish.err; then
      SHA=$(git rev-parse HEAD)
      curl -s -m 8 -d "{\"sha\":\"$SHA\",\"ts\":$TS}" https://ntfy.sh/$TOPIC > /dev/null
    fi
  fi
  sleep 12
done
