import('./server.js').catch(e=>{console.error(e);postMessage({fatal:e.message})})
