const fs = require('fs')
const path = 'packages/stage-pages/src/pages/settings/providers/speech/volcengine.vue'
let s = fs.readFileSync(path, 'utf8')
const bad = /(recordingInProgress'\))[\s\S]*?(\n  catch)/m
s = s.replace(bad, '$1$2')
fs.writeFileSync(path, s)
console.log('Done')
