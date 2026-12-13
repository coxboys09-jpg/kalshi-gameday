#!/bin/bash
# restarts the relay + publisher if either dies
cd /workspace/kalshi-gameday/relay
while true; do
  pgrep -f "node server.js" >/dev/null || (nohup node server.js >> relay.log 2>&1 &)
  pgrep -f "publish.sh" >/dev/null || (nohup ./publish.sh >> publish.log 2>&1 &)
  sleep 20
done
