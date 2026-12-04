/* Regras da consulta de calçados (usadas pela tela e pela página de atualização). */
(function (root) {
  'use strict';

  var TAMANHOS = [37, 38, 39, 40, 41, 42, 43, 44];
  var NAO_CALCADO = /^(CALCA|BERMUDA|CAMISA|CAMISETA|CINTO|SHORT)/;

  function norm(s) {
    return String(s == null ? '' : s)
      .normalize('NFD').replace(/[̀-ͯ]/g, '')
      .toUpperCase().replace(/\s+/g, ' ').trim();
  }

  function texto(v) {
    return String(v == null ? '' : v).replace(/\s+/g, ' ').trim();
  }

  function numero(v) {
    if (typeof v === 'number') return v;
    var s = String(v == null ? '' : v).trim();
    if (s.indexOf(',') >= 0) s = s.replace(/\./g, '').replace(',', '.');
    var n = Number(s);
    return isNaN(n) ? 0 : n;
  }

  /* linhas: [{produto, qtd}] -> [{n, t:[8 quantidades de 37 a 44], f: pares fora de 37-44}]
     apelidos (opcional): { CHAVE_DO_NOME_NO_ESTOQUE: {de, para} } troca o nome do estoque pelo nome da Lista */
  function agruparEstoque(linhas, apelidos) {
    var mapa = new Map();
    linhas.forEach(function (r) {
      var nome = texto(r.produto);
      var m = nome.match(/^(.*?)\s*([0-9]+)$/);
      if (!m || !m[1]) return;
      var tam = Number(m[2]);
      if (tam < 33 || tam > 48 || NAO_CALCADO.test(norm(nome))) return;
      var q = numero(r.qtd);
      if (!(q > 0)) q = 0;
      var base = m[1].trim();
      var key = norm(base);
      var ap = apelidos && apelidos[key];
      if (ap && ap.para) { base = ap.para; key = norm(base); }
      var o = mapa.get(key);
      if (!o) {
        o = { n: base, t: [0, 0, 0, 0, 0, 0, 0, 0], f: 0 };
        mapa.set(key, o);
      }
      var i = TAMANHOS.indexOf(tam);
      if (i >= 0) o.t[i] += q; else o.f += q;
    });
    return Array.from(mapa.values()).sort(function (a, b) {
      return a.n.localeCompare(b.n, 'pt');
    });
  }

  /* linhas: [{modelo, cor, tamanhos, local}] -> [[modelo, cor, tamanhos, local]] */
  function lerLista(linhas) {
    var out = [];
    linhas.forEach(function (r) {
      var modelo = texto(r.modelo);
      var local = texto(r.local);
      if (!modelo || !local || modelo.charAt(0) === '(') return;
      out.push([modelo, texto(r.cor), texto(r.tamanhos).replace(/^'/, ''), local]);
    });
    return out;
  }

  /* estoque (de agruparEstoque) + lista (de lerLista) -> modelos com os locais de cada um */
  function juntar(estoque, lista) {
    var locs = new Map();
    lista.forEach(function (r) {
      var k = norm(r[0] + ' ' + r[1]);
      if (!locs.has(k)) locs.set(k, []);
      locs.get(k).push({
        local: r[3],
        txt: r[2],
        tams: (r[2].match(/[0-9]+/g) || []).map(Number)
      });
    });
    var chaves = new Set();
    var modelos = estoque.map(function (e) {
      var key = norm(e.n);
      chaves.add(key);
      var partes = e.n.split(' ');
      var total = 0;
      e.t.forEach(function (q) { total += q; });
      return {
        key: key,
        nome: e.n,
        modelo: partes[0],
        cor: partes.slice(1).join(' '),
        t: e.t,
        total: total,
        fora: e.f || 0,
        locais: locs.get(key) || []
      };
    });
    var semEstoque = [];
    lista.forEach(function (r) {
      var k = norm(r[0] + ' ' + r[1]);
      var nome = (r[0] + ' ' + r[1]).trim();
      if (!chaves.has(k) && semEstoque.indexOf(nome) < 0) semEstoque.push(nome);
    });
    return { modelos: modelos, listaSemEstoque: semEstoque };
  }

  /* locais onde está o tamanho pedido (texto) */
  function localDoTamanho(m, tam) {
    return m.locais.filter(function (l) { return l.tams.indexOf(tam) >= 0; })
      .map(function (l) { return l.local; }).join(' · ');
  }

  function totais(modelos) {
    var pares = 0;
    modelos.forEach(function (m) { pares += m.total; });
    return { pares: pares, modelos: modelos.length };
  }

  /* iso 'AAAA-MM-DD'; hoje: Date. Devolve {nivel:'ok'|'bad'|'warn', texto} */
  function statusData(iso, hoje) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || '');
    if (!m) return { nivel: 'warn', texto: 'Sem data do estoque' };
    var d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
    var h = new Date(hoje.getFullYear(), hoje.getMonth(), hoje.getDate());
    var dias = Math.round((h - d) / 86400000);
    var dm = m[3] + '/' + m[2];
    if (dias < 0) return { nivel: 'warn', texto: 'Data do estoque no futuro · ' + dm };
    if (dias === 0) return { nivel: 'ok', texto: 'Estoque de hoje · ' + dm };
    if (dias === 1) return { nivel: 'ok', texto: 'Estoque de ontem · ' + dm };
    return { nivel: 'bad', texto: 'Estoque de ' + dm + ' · há ' + dias + ' dias. Atualize' };
  }

  var api = {
    TAMANHOS: TAMANHOS, norm: norm, texto: texto, numero: numero,
    agruparEstoque: agruparEstoque, lerLista: lerLista, juntar: juntar,
    localDoTamanho: localDoTamanho, totais: totais, statusData: statusData
  };
  root.Nucleo = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
