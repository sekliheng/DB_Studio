#!/bin/sh
# DBStudio Web sample data for Redis 7. Idempotent: skips if already seeded.
set -e
R="redis-cli -h redis"
if [ "$($R EXISTS seed:done)" = "1" ]; then echo "redis already seeded"; exit 0; fi
{
  i=1
  while [ $i -le 300 ]; do
    echo "SET user:$i:name \"User $i\""
    echo "HSET session:$i user_id $i ip 10.0.0.$((i % 255)) agent \"Mozilla/5.0\""
    echo "EXPIRE session:$i $((3600 + i))"
    echo "ZADD leaderboard $((i * 37 % 1000)) player:$i"
    echo "SADD tags:product:$((i % 50)) tag$((i % 7)) tag$((i % 11))"
    echo "RPUSH queue:emails \"email-$i@example.com\""
    echo "XADD events:stream * type click user $i"
    echo "INCRBY counter:pageviews $i"
    i=$((i + 1))
  done
  echo 'SET config:feature_flags "{\"darkMode\":true,\"beta\":[\"sql-ai\",\"charts\"]}"'
  echo 'SET cache:homepage "<html>cached</html>" EX 600'
  echo 'SET seed:done 1'
} | $R --pipe
echo "redis seeded"
