let draining = false; let started = false;
function markStarted(){ started = true; }
function isStarted(){ return started; }
function beginDrain(){ draining = true; }
function isDraining(){ return draining; }
module.exports = { markStarted, isStarted, beginDrain, isDraining };
