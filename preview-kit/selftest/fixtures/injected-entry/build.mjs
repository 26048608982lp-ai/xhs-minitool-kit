// startDev 的自测夹具：默认会先跑一次 node build.mjs，自测用 built.txt 的存在与否判断「跑没跑构建」
import fs from 'node:fs'
fs.writeFileSync('built.txt', 'ok')
