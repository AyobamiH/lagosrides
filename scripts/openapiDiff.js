#!/usr/bin/env node
// Compares Express registered routes to openapi.yaml paths for drift detection (basic heuristic)
require('../env');
const fs = require('fs');
const path = require('path');
const yaml = require('js-yaml');
process.env.NODE_ENV = 'test';
const app = require('../index');

function listAppRoutes(app) {
  const routes = [];
  const stack = app._router?.stack || [];
  function pushRoute(route, prefix='') {
    let path = prefix + route.path;
    path = cleanPath(path);
    const methods = Object.keys(route.methods).filter(m => route.methods[m]);
    for (const m of methods) routes.push({ method: m.toUpperCase(), path });
  }
  for (const layer of stack) {
    if (layer.route) {
      pushRoute(layer.route);
    } else if (layer.name === 'router' && layer.handle?.stack && layer.regexp) {
      let source = layer.regexp.source;
      // Drop leading ^ and trailing $ and flags artifacts
      source = source.replace(/^\^/, '').replace(/\$$/, '');
      // Unescape slashes
      source = source.replace(/\\\//g, '/');
      // Remove express path-to-regexp groups (non-capturing, lookaheads)
      source = source.replace(/\(\?:[^)]*\)/g, '') // non-capturing groups
                     .replace(/\(\?=[^)]*\)/g, '') // lookaheads
                     .replace(/\(\?<=?[^)]*\)/g, ''); // (rare) lookbehinds
      // Remove inline quantifiers for optional trailing slashes
      source = source.replace(/\/\?/g, '/');
      // Remove duplicate slashes
      source = source.replace(/\/+/g, '/');
      // Trim trailing slash (except root)
      if (source.length > 1) source = source.replace(/\/$/, '');
      // Remove any residual regex tokens
      source = source.replace(/[^A-Za-z0-9_\-/:{}]/g, '');
      if (source && !source.startsWith('/')) source = '/' + source;
      source = cleanPath(source);
      for (const l2 of layer.handle.stack) {
        if (l2.route) pushRoute(l2.route, source);
      }
    }
  }
  return routes;
}
function cleanPath(p) {
  // Collapse multiple slashes
  p = p.replace(/\/+/g, '/');
  // Remove artefacts like '/(?=/|$)' if any slipped through
  p = p.replace(/\/?\(\?=\/\|\$\)/g, '');
  // Trim trailing slash (except root)
  if (p.length > 1 && p.endsWith('/')) p = p.slice(0, -1);
  return p;
}

function normalize(p) {
  p = cleanPath(p);
  // Replace express :param with {param}
  p = p.replace(/:\w+/g, '{param}');
  // Replace any {name} with generic {param}
  p = p.replace(/\{\w+\}/g, '{param}');
  return p;
}

function main() {
  const oaPath = path.join(__dirname, '..', 'docs', 'openapi.yaml');
  const doc = yaml.load(fs.readFileSync(oaPath, 'utf8'));
  const specPaths = doc.paths || {};
  const routes = listAppRoutes(app);
  const missing = [];
  const methodDrift = [];
  const specOrphans = [];
  const includeInternal = /^true$/i.test(process.env.OPENAPI_INCLUDE_INTERNAL || 'false');
  const ignorePatterns = [
    /^\/api\/driver\//,          // legacy unversioned driver
    /^\/api\/drivers\//,         // legacy plural driver
    /^\/api\/users\//,           // legacy user auth
    /^\/$/,                       // root health/banner
    /^\/api\/v1\/ride\/request$/ // singular legacy ride request
  ];
  if (!includeInternal) {
    ignorePatterns.push(/^\/internal\//); // treat all internal ops/admin endpoints as out-of-spec by default
  }
  for (const r of routes) {
    const specMatch = Object.keys(specPaths).find(sp => normalize(sp) === normalize(r.path));
    if (!specMatch) {
      if (!ignorePatterns.some(rx => rx.test(r.path))) missing.push(r);
      continue;
    }
    const specMethods = Object.keys(specPaths[specMatch]).map(m => m.toUpperCase());
    if (!specMethods.includes(r.method)) methodDrift.push({ path: specMatch, method: r.method, specMethods });
  }
  for (const sp of Object.keys(specPaths)) {
    const anyRoute = routes.some(r => normalize(r.path) === normalize(sp));
    if (!anyRoute) specOrphans.push(sp);
  }
  const report = { totalExpress: routes.length, specCount: Object.keys(specPaths).length, missingInSpec: missing, methodDrift, specOrphans };
  console.log(JSON.stringify(report, null, 2));
  if (missing.length || methodDrift.length) process.exitCode = 2; // fail CI on drift
}

main();