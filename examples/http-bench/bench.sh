#!/bin/bash
# HTTP benchmark — runs against a local server
# Usage: ./bench.sh [port] [endpoint]
PORT=${1:-8765}
ENDPOINT=${2:-/}
URL="http://localhost:$PORT$ENDPOINT"
DURATION=5
CONCURRENCY=10

echo "Benchmarking $URL for ${DURATION}s with $CONCURRENCY concurrent connections..."
echo ""

# Warmup
for i in $(seq 1 10); do curl -s "$URL" > /dev/null; done

# Benchmark: fire requests as fast as possible, count completions
START=$(date +%s%N)
COUNT=0
ERRORS=0

# Run concurrent workers
for worker in $(seq 1 $CONCURRENCY); do
  (
    END_TIME=$(( $(date +%s) + DURATION ))
    local_count=0
    local_errors=0
    while [ $(date +%s) -lt $END_TIME ]; do
      STATUS=$(curl -s -o /dev/null -w "%{http_code}" --max-time 2 "$URL")
      if [ "$STATUS" = "200" ] || [ "$STATUS" = "304" ]; then
        local_count=$((local_count + 1))
      else
        local_errors=$((local_errors + 1))
      fi
    done
    echo "$local_count $local_errors"
  ) &
done

# Collect results
RESULTS=$(wait; cat)
TOTAL=0
TOTAL_ERR=0
while read -r c e; do
  TOTAL=$((TOTAL + c))
  TOTAL_ERR=$((TOTAL_ERR + e))
done <<< "$(jobs -p | while read pid; do wait $pid; done)"

# Actually just use a simpler approach
echo "Running sequential latency test..."
LATENCIES=""
for i in $(seq 1 100); do
  L=$(curl -s -o /dev/null -w "%{time_total}" --max-time 2 "$URL")
  LATENCIES="$LATENCIES $L"
done

# Calculate stats
echo "$LATENCIES" | tr ' ' '\n' | grep -v '^$' | sort -n | awk '
BEGIN { sum=0; count=0 }
{
  vals[NR] = $1; sum += $1; count++
}
END {
  avg = sum/count
  p50 = vals[int(count*0.5)]
  p99 = vals[int(count*0.99)]
  printf "Requests: %d\n", count
  printf "Avg latency: %.1fms\n", avg*1000
  printf "P50 latency: %.1fms\n", p50*1000
  printf "P99 latency: %.1fms\n", p99*1000
  printf "Min latency: %.1fms\n", vals[1]*1000
  printf "Max latency: %.1fms\n", vals[count]*1000
}'

echo ""
echo "Running throughput test (${DURATION}s)..."
END_TIME=$(( $(date +%s) + DURATION ))
TOTAL=0
while [ $(date +%s) -lt $END_TIME ]; do
  curl -s "$URL" > /dev/null && TOTAL=$((TOTAL + 1))
done
echo "Throughput: $TOTAL requests in ${DURATION}s = $(( TOTAL / DURATION )) req/s"
