#!/bin/zsh
# 雙擊啟動：在本機開一個小伺服器並打開瀏覽器。關掉這個視窗就停止。
cd "$(dirname "$0")"
(sleep 1; open "http://localhost:8731") &
/usr/bin/python3 serve.py
