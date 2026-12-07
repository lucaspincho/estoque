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

  function tamanhoValido(n) { return n >= 33 && n <= 48; }

  /* "40, 42x2, 2x43" -> [{tam:40,q:1},{tam:42,q:2},{tam:43,q:2}]
     Sem "x", vale 1 par. Número que não parece tamanho de calçado (33 a 48) é ignorado. */
  function lerTamanhos(txt) {
    var s = String(txt == null ? '' : txt).toLowerCase()
      .replace(/[×*]/g, 'x').replace(/\s*x\s*/g, 'x');
    var out = [];
    s.split(/[^0-9x]+/).forEach(function (tk) {
      if (!tk) return;
      var tam, q, m = /^(\d{1,3})$/.exec(tk);
      if (m) { tam = Number(m[1]); q = 1; }
      else {
        m = /^(\d{1,3})x(\d{1,3})$/.exec(tk);
        if (!m) return;
        var a = Number(m[1]), b = Number(m[2]);
        if (tamanhoValido(a) && !tamanhoValido(b)) { tam = a; q = b; }
        else if (tamanhoValido(b) && !tamanhoValido(a)) { tam = b; q = a; }
        else return;
      }
      if (tamanhoValido(tam) && q > 0) out.push({ tam: tam, q: q });
    });
    return out;
  }

  /* estoque (de agruparEstoque) + lista (de lerLista) -> modelos.
     A Lista é o mapa do que está exposto na loja (padrão: 1 par por tamanho listado; "40x2" = 2 pares).
     O mapa vale mais que o sistema: na loja = o que a Lista diz; depósito = o que o sistema tem a mais que o mapa
     (nunca negativo); total mostrado = loja + depósito. Se a Lista tem mais pares que o sistema, isso só vira aviso. */
  function juntar(estoque, lista) {
    var pedidos = new Map();
    lista.forEach(function (r) {
      var k = norm(r[0] + ' ' + r[1]);
      var arr = pedidos.get(k);
      if (!arr) { arr = []; pedidos.set(k, arr); }
      lerTamanhos(r[2]).forEach(function (x) {
        var ln = norm(r[3]);
        var igual = arr.filter(function (y) { return y.tam === x.tam && y.ln === ln; })[0];
        if (igual) igual.q = Math.max(igual.q, x.q);   /* linha repetida não soma */
        else arr.push({ local: r[3], ln: ln, tam: x.tam, q: x.q });
      });
    });
    var chaves = new Set();
    var modelos = estoque.map(function (e) {
      var key = norm(e.n);
      chaves.add(key);
      var partes = e.n.split(' ');
      var total = 0;
      var pe = pedidos.get(key) || [];
      var loja = [], dep = [], tef = [], sis = [], porTam = [], excesso = [], lojaTotal = 0, depTotal = 0, totalSis = 0;
      TAMANHOS.forEach(function (tam, i) {
        var pedido = 0, lst = [], nomes = [];
        pe.forEach(function (c) {
          if (c.tam !== tam) return;
          pedido += c.q;
          nomes.push(c.local);
          lst.push({ local: c.local, q: c.q });
        });
        var sistema = e.t[i];
        var d = Math.max(0, sistema - pedido);
        loja.push(pedido);
        dep.push(d);
        sis.push(sistema);
        tef.push(pedido + d);
        porTam.push(lst);
        lojaTotal += pedido; depTotal += d; totalSis += sistema;
        if (pedido > sistema) excesso.push({ tam: tam, pedido: pedido, estoque: sistema, locais: nomes });
      });
      total = lojaTotal + depTotal;
      /* um chip por local, na ordem em que aparecem na Lista */
      var locais = [], idx = {};
      pe.forEach(function (c) {
        if (idx[c.ln] === undefined) { idx[c.ln] = locais.length; locais.push({ local: c.local, tams: [], qs: [] }); }
      });
      TAMANHOS.forEach(function (tam, i) {
        porTam[i].forEach(function (x) {
          var l = locais[idx[norm(x.local)]];
          l.tams.push(tam); l.qs.push(x.q);
        });
      });
      locais = locais.filter(function (l) { return l.tams.length; });
      locais.forEach(function (l) {
        l.txt = l.tams.map(function (t, j) { return l.qs[j] > 1 ? t + '×' + l.qs[j] : String(t); }).join(', ');
      });
      return {
        key: key,
        nome: e.n,
        modelo: partes[0],
        cor: partes.slice(1).join(' '),
        t: tef,
        sis: sis,
        total: total,
        totalSis: totalSis,
        fora: e.f || 0,
        naLista: pe.length > 0,
        loja: loja,
        dep: dep,
        porTam: porTam,
        lojaTotal: lojaTotal,
        depTotal: depTotal,
        excesso: excesso,
        locais: locais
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

  /* situação de um tamanho: {total, loja, dep, locais:[{local,q}]} */
  function situacao(m, tam) {
    var i = TAMANHOS.indexOf(tam);
    if (i < 0) return { total: 0, sis: 0, dif: 0, loja: 0, dep: 0, locais: [] };
    return { total: m.t[i], sis: m.sis[i], dif: Math.max(0, m.loja[i] - m.sis[i]), loja: m.loja[i], dep: m.dep[i], locais: m.porTam[i] };
  }

  /* locais onde está o tamanho pedido (texto) */
  function localDoTamanho(m, tam) {
    return situacao(m, tam).locais.map(function (l) { return l.local; }).join(' · ');
  }

  function totais(modelos) {
    var pares = 0, loja = 0, dep = 0, sistema = 0;
    modelos.forEach(function (m) { pares += m.total; loja += m.lojaTotal; dep += m.depTotal; sistema += m.totalSis; });
    return { pares: pares, sistema: sistema, loja: loja, dep: dep, modelos: modelos.length };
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
    lerTamanhos: lerTamanhos, situacao: situacao,
    localDoTamanho: localDoTamanho, totais: totais, statusData: statusData
  };
  root.Nucleo = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
