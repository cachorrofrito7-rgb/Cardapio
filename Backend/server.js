/**
 * server.js — Backend Multi-tenant para Cardápio Digital & Painel Admin
 * Compatível com admin.html (admin_4.html) e index.html (multi-tenant)
 *
 * Instalação:
 *   npm init -y
 *   npm install express cors
 *   node server.js
 *
 * Variáveis de ambiente opcionais:
 *   PORT=3000
 *   DATA_DIR=./data
 *   UPLOAD_DIR=./uploads
 *   JWT_SECRET=sua-chave-secreta
 */

const express = require("express");
const cors = require("cors");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const app = express();
const PORT = Number(process.env.PORT || 3000);
const DATA_DIR = path.resolve(process.env.DATA_DIR || path.join(__dirname, "data"));
const UPLOAD_DIR = path.resolve(process.env.UPLOAD_DIR || path.join(__dirname, "uploads"));
const TOKEN_SECRET = process.env.JWT_SECRET || "pasteldogloria-dev-secret-change-in-prod";

fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(UPLOAD_DIR, { recursive: true });

const ALLOWED_ORIGINS = (process.env.ALLOWED_ORIGINS || "")
  .split(",")
  .map(s => s.trim())
  .filter(Boolean);

app.use(cors({
  origin: ALLOWED_ORIGINS.length
    ? (origin, cb) => (!origin || ALLOWED_ORIGINS.includes(origin)) ? cb(null, true) : cb(new Error("Origem não permitida pelo CORS"))
    : true
}));
app.use(express.json({ limit: "15mb" }));
app.use(express.urlencoded({ extended: true, limit: "15mb" }));

// Serve arquivos estáticos (index.html, admin.html, uploads, logos)
app.use("/uploads", express.static(UPLOAD_DIR));
app.use(express.static(__dirname));

// -----------------------------------------------------------------------------
// Utilitários de senha (scrypt) e token assinado (HMAC-SHA256)
// -----------------------------------------------------------------------------
function hashSenha(senha, salt = crypto.randomBytes(16).toString("hex")) {
  const hash = crypto.scryptSync(String(senha), salt, 64).toString("hex");
  return `${salt}:${hash}`;
}

function verificarSenha(senha, stored) {
  if (!stored || !stored.includes(":")) return false;
  const [salt, keyHex] = stored.split(":");
  const hashBuffer = crypto.scryptSync(String(senha), salt, 64);
  const keyBuffer = Buffer.from(keyHex, "hex");
  if (hashBuffer.length !== keyBuffer.length) return false;
  return crypto.timingSafeEqual(hashBuffer, keyBuffer);
}

function criarToken(payload) {
  const data = Buffer.from(JSON.stringify({ ...payload, iat: Date.now() })).toString("base64url");
  const sig = crypto.createHmac("sha256", TOKEN_SECRET).update(data).digest("base64url");
  return `${data}.${sig}`;
}

function lerToken(token) {
  if (!token || !token.includes(".")) return null;
  const [data, sig] = token.split(".");
  const expected = crypto.createHmac("sha256", TOKEN_SECRET).update(data).digest("base64url");
  if (sig !== expected) return null;
  try {
    return JSON.parse(Buffer.from(data, "base64url").toString("utf8"));
  } catch {
    return null;
  }
}

// -----------------------------------------------------------------------------
// Persistência em JSON (1 arquivo por tenant + índice de usuários)
// -----------------------------------------------------------------------------
const DB_FILE = path.join(DATA_DIR, "db.json");

function horariosPadrao() {
  return {
    dias: {
      0: { nome: "Domingo",       aberta: true,  abre: "18:00", fecha: "23:00" },
      1: { nome: "Segunda-feira", aberta: false, abre: "18:00", fecha: "23:00" },
      2: { nome: "Terça-feira",   aberta: true,  abre: "18:00", fecha: "23:00" },
      3: { nome: "Quarta-feira",  aberta: true,  abre: "18:00", fecha: "23:00" },
      4: { nome: "Quinta-feira",  aberta: true,  abre: "18:00", fecha: "23:00" },
      5: { nome: "Sexta-feira",   aberta: true,  abre: "18:00", fecha: "23:59" },
      6: { nome: "Sábado",        aberta: true,  abre: "18:00", fecha: "23:59" }
    },
    pausas: []
  };
}

function criarTenantPadrao(slug = "default", nome = "Pastel do Glória") {
  return {
    loja: {
      slug,
      nome,
      subtitulo: "Faça seu pedido online",
      cor_primaria: "#E11D2A",
      logo: "loja-logo.jpg",
      tempoEntrega: "45 - 70 min",
      entregaAtiva: true,
      raioMaximoKm: 10,
      taxaBase: 5,
      tarifaKm: { "1": 4, "2": 5, "3": 6, "4": 7, "5": 8, "6": 9, "7": 10, "8": 12, "9": 14, "10": 16 },
      impressora: {
        autoImprimirNovoPedido: false,
        larguraPapel: "58mm",
        copias: 1,
        mostrarObservacoes: true
      }
    },
    faixasEntrega: [
      { ateKm: 1, taxa: 4 }, { ateKm: 2, taxa: 5 }, { ateKm: 3, taxa: 6 },
      { ateKm: 4, taxa: 7 }, { ateKm: 5, taxa: 8 }, { ateKm: 6, taxa: 9 },
      { ateKm: 7, taxa: 10 }, { ateKm: 8, taxa: 12 }, { ateKm: 9, taxa: 14 },
      { ateKm: 10, taxa: 16 }
    ],
    horarios: horariosPadrao(),
    produtos: [],
    adicionais: [
      { id: "adic-1", nome: "Catupiry", tipo: "salgado", preco: 5, ativo: true },
      { id: "adic-2", nome: "Cheddar",  tipo: "salgado", preco: 5, ativo: true },
      { id: "adic-3", nome: "Chocolate Extra", tipo: "doce", preco: 6, ativo: true }
    ],
    pedidos: [],
    fluxoCaixa: [],
    usuarios: [
      {
        usuario: "gloria",
        nome: "Administrador",
        role: "admin",
        senhaHash: hashSenha("1234")
      }
    ]
  };
}

function carregarDB() {
  if (!fs.existsSync(DB_FILE)) {
    const inicial = { tenants: { default: criarTenantPadrao("default", "Pastel do Glória") } };
    fs.writeFileSync(DB_FILE, JSON.stringify(inicial, null, 2), "utf8");
    return inicial;
  }
  try {
    return JSON.parse(fs.readFileSync(DB_FILE, "utf8"));
  } catch {
    return { tenants: { default: criarTenantPadrao("default", "Pastel do Glória") } };
  }
}

function salvarDB(db) {
  fs.writeFileSync(DB_FILE, JSON.stringify(db, null, 2), "utf8");
}

function normalizarSlug(slug) {
  const s = String(slug || "default").trim().toLowerCase().replace(/[^a-z0-9-_]/g, "");
  return s || "default";
}

function obterTenant(db, slug) {
  const key = normalizarSlug(slug);
  if (!db.tenants[key]) {
    db.tenants[key] = criarTenantPadrao(key, key === "default" ? "Pastel do Glória" : `Loja ${key}`);
    salvarDB(db);
  }
  return db.tenants[key];
}

// -----------------------------------------------------------------------------
// Middleware de autenticação (Bearer token)
// -----------------------------------------------------------------------------
function autenticar(req, res, next) {
  const auth = req.headers.authorization || "";
  const token = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
  const payload = lerToken(token);
  if (!payload || !payload.usuario) {
    return res.status(401).json({ erro: "Sessão inválida ou expirada." });
  }
  req.user = payload;
  req.tenantSlug = normalizarSlug(payload.slug || req.query.loja || req.headers["x-tenant-slug"] || "default");
  next();
}

// -----------------------------------------------------------------------------
// Saúde da API
// -----------------------------------------------------------------------------
app.get("/api/health", (req, res) => {
  res.json({ ok: true, status: "online", timestamp: new Date().toISOString() });
});

// -----------------------------------------------------------------------------
// Autenticação (Login, Cadastro e Alteração de Senha)
// -----------------------------------------------------------------------------
app.post("/api/auth/login", (req, res) => {
  const db = carregarDB();
  const slug = normalizarSlug(req.body.slug || req.headers["x-tenant-slug"] || "default");
  const tenant = obterTenant(db, slug);

  const usuario = String(req.body.usuario || "").trim().toLowerCase();
  const senha = String(req.body.senha || "");
  const found = tenant.usuarios.find(u => u.usuario === usuario);

  if (!found || !verificarSenha(senha, found.senhaHash)) {
    return res.status(401).json({ erro: "Usuário ou senha inválidos." });
  }

  const token = criarToken({ usuario: found.usuario, role: found.role || "admin", slug });
  res.json({ token, usuario: found.usuario, nome: found.nome, role: found.role || "admin", slug });
});

app.post("/api/auth/register", (req, res) => {
  const db = carregarDB();
  const slug = normalizarSlug(req.body.slug || req.headers["x-tenant-slug"] || "default");
  const tenant = obterTenant(db, slug);

  const usuario = String(req.body.usuario || "").trim().toLowerCase();
  const senha = String(req.body.senha || "");
  const nome = String(req.body.nome || usuario).trim();

  if (usuario.length < 3 || senha.length < 4) {
    return res.status(400).json({ erro: "Usuário (mín. 3) e senha (mín. 4) são obrigatórios." });
  }
  if (tenant.usuarios.some(u => u.usuario === usuario)) {
    return res.status(409).json({ erro: "Este login já existe." });
  }

  tenant.usuarios.push({ usuario, nome, role: "admin", senhaHash: hashSenha(senha) });
  salvarDB(db);

  const token = criarToken({ usuario, role: "admin", slug });
  res.status(201).json({ token, usuario, nome, role: "admin", slug });
});

app.put("/api/auth/senha", autenticar, (req, res) => {
  const db = carregarDB();
  const tenant = obterTenant(db, req.tenantSlug);

  const alvo = String(req.body.usuarioAlvo || req.user.usuario).trim().toLowerCase();
  const senhaAtual = String(req.body.senhaAtual || "");
  const novaSenha = String(req.body.novaSenha || "");

  if (novaSenha.length < 4) {
    return res.status(400).json({ erro: "A nova senha deve ter pelo menos 4 caracteres." });
  }

  const userObj = tenant.usuarios.find(u => u.usuario === alvo);
  if (!userObj) return res.status(404).json({ erro: "Usuário não encontrado." });

  if (req.user.usuario === alvo && !verificarSenha(senhaAtual, userObj.senhaHash)) {
    return res.status(401).json({ erro: "Senha atual incorreta." });
  }

  userObj.senhaHash = hashSenha(novaSenha);
  salvarDB(db);
  res.json({ ok: true });
});

// -----------------------------------------------------------------------------
// Rotas Públicas (index.html multi-tenant)
// -----------------------------------------------------------------------------
function montarCardapioPublico(tenant) {
  return {
    loja: { ...tenant.loja, adicionais: tenant.adicionais, horarios: tenant.horarios },
    produtos: tenant.produtos,
    adicionais: tenant.adicionais,
    horarios: tenant.horarios,
    faixasEntrega: tenant.faixasEntrega
  };
}

app.get("/api/public/:slug/cardapio", (req, res) => {
  const db = carregarDB();
  const tenant = obterTenant(db, req.params.slug);
  res.json(montarCardapioPublico(tenant));
});

app.get("/api/cardapio", (req, res) => {
  const db = carregarDB();
  const tenant = obterTenant(db, req.query.loja || req.query.slug || "default");
  res.json(montarCardapioPublico(tenant));
});

app.get("/api/produtos", (req, res) => {
  const db = carregarDB();
  const tenant = obterTenant(db, req.query.loja || req.query.slug || "default");
  res.json({ produtos: tenant.produtos });
});

function registrarPedido(req, res, slug) {
  const db = carregarDB();
  const tenant = obterTenant(db, slug);

  const novo = {
    id: req.body.id || `PED-${Date.now().toString().slice(-6)}`,
    clienteNome: String(req.body.clienteNome || "Cliente").trim(),
    telefone: String(req.body.telefone || "").trim(),
    tipoEntrega: String(req.body.tipoEntrega || "Entrega (Delivery)"),
    endereco: String(req.body.endereco || "").trim(),
    pagamento: String(req.body.pagamento || "Pix"),
    obs: String(req.body.obs || "").trim(),
    itens: Array.isArray(req.body.itens) ? req.body.itens : [],
    subtotal: Number(req.body.subtotal || 0),
    taxaEntrega: Number(req.body.taxaEntrega || 0),
    total: Number(req.body.total || 0),
    status: "novo",
    timestamp: new Date().toISOString()
  };

  tenant.pedidos.unshift(novo);

  // Lança entrada automática no fluxo de caixa
  tenant.fluxoCaixa.unshift({
    id: `fc-${Date.now()}`,
    tipo: "entrada",
    valor: novo.total,
    pagamento: novo.pagamento,
    categoria: "Pedido Vitrine",
    descricao: `Pedido #${novo.id} - ${novo.clienteNome}`,
    dataHoraLocal: novo.timestamp,
    origem: "pedido",
    timestamp: novo.timestamp
  });

  salvarDB(db);
  res.status(201).json({ ok: true, pedido: novo });
}

app.post("/api/public/:slug/pedidos", (req, res) => registrarPedido(req, res, req.params.slug));
app.post("/api/pedidos", (req, res) => registrarPedido(req, res, req.body.slug || "default"));

// -----------------------------------------------------------------------------
// Horários e Pausas (admin.html)
// -----------------------------------------------------------------------------
app.get("/api/horarios", (req, res) => {
  const db = carregarDB();
  const auth = req.headers.authorization || "";
  const payload = auth.startsWith("Bearer ") ? lerToken(auth.slice(7).trim()) : null;
  const slug = payload?.slug || req.query.loja || "default";
  const tenant = obterTenant(db, slug);
  res.json(tenant.horarios || horariosPadrao());
});

app.post("/api/horarios", autenticar, (req, res) => {
  const db = carregarDB();
  const tenant = obterTenant(db, req.tenantSlug);
  tenant.horarios = {
    dias: req.body.dias || tenant.horarios.dias,
    pausas: Array.isArray(req.body.pausas) ? req.body.pausas : []
  };
  salvarDB(db);
  res.json({ ok: true, horarios: tenant.horarios });
});

// -----------------------------------------------------------------------------
// Rotas Admin (Protegidas por Bearer Token)
// -----------------------------------------------------------------------------
app.get("/api/admin/dados", autenticar, (req, res) => {
  const db = carregarDB();
  const tenant = obterTenant(db, req.tenantSlug);
  res.json({
    usuarioAtual: req.user.usuario,
    slug: req.tenantSlug,
    loja: tenant.loja,
    faixasEntrega: tenant.faixasEntrega,
    produtos: tenant.produtos,
    adicionais: tenant.adicionais,
    pedidos: tenant.pedidos,
    fluxoCaixa: tenant.fluxoCaixa,
    usuarios: tenant.usuarios.map(({ senhaHash, ...u }) => u)
  });
});

app.put("/api/admin/loja", autenticar, (req, res) => {
  const db = carregarDB();
  const tenant = obterTenant(db, req.tenantSlug);
  tenant.loja = { ...tenant.loja, ...req.body };
  if (Array.isArray(req.body.adicionais)) tenant.adicionais = req.body.adicionais;
  salvarDB(db);
  res.json({ ok: true, loja: tenant.loja });
});

// Upload de imagem (salva base64 em /uploads)
app.post("/api/admin/upload", autenticar, (req, res) => {
  const raw = req.body.imagemBase64 || req.body.imagem || "";
  if (!raw || !raw.startsWith("data:image/")) {
    return res.status(400).json({ erro: "Imagem inválida." });
  }
  const match = raw.match(/^data:image\/([a-zA-Z0-9+]+);base64,(.+)$/);
  if (!match) return res.status(400).json({ erro: "Formato base64 inválido." });

  const ext = match[1].replace("jpeg", "jpg");
  const buffer = Buffer.from(match[2], "base64");
  const filename = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;
  fs.writeFileSync(path.join(UPLOAD_DIR, filename), buffer);

  res.json({ ok: true, url: `uploads/${filename}`, caminho: `uploads/${filename}`, imagem: `uploads/${filename}` });
});

// Produtos
app.post("/api/admin/produtos", autenticar, (req, res) => {
  const db = carregarDB();
  const tenant = obterTenant(db, req.tenantSlug);
  const prod = {
    id: req.body.id || `prod-${Date.now()}`,
    categoria: String(req.body.categoria || "salgados"),
    nome: String(req.body.nome || "Novo item").trim(),
    descricao: String(req.body.descricao || "").trim(),
    imagem: String(req.body.imagem || "").trim(),
    precoBase: Number(req.body.precoBase ?? req.body.precoUnico ?? 0),
    precoUnico: req.body.temTamanhos ? null : Number(req.body.precoUnico ?? req.body.precoBase ?? 0),
    temTamanhos: Boolean(req.body.temTamanhos),
    tamanhos: req.body.temTamanhos ? (req.body.tamanhos || { medio: Number(req.body.precoMedio || 0), big: Number(req.body.precoBig || 0) }) : null,
    disponivel: req.body.disponivel !== false,
    ativo: req.body.ativo !== false
  };
  tenant.produtos.push(prod);
  salvarDB(db);
  res.status(201).json({ ok: true, produto: prod });
});

app.put("/api/admin/produtos/:id", autenticar, (req, res) => {
  const db = carregarDB();
  const tenant = obterTenant(db, req.tenantSlug);
  const idx = tenant.produtos.findIndex(p => String(p.id) === String(req.params.id));
  if (idx === -1) return res.status(404).json({ erro: "Produto não encontrado." });
  tenant.produtos[idx] = { ...tenant.produtos[idx], ...req.body };
  salvarDB(db);
  res.json({ ok: true, produto: tenant.produtos[idx] });
});

function toggleDisponibilidadeProduto(req, res) {
  const db = carregarDB();
  const tenant = obterTenant(db, req.tenantSlug);
  const prod = tenant.produtos.find(p => String(p.id) === String(req.params.id));
  if (!prod) return res.status(404).json({ erro: "Produto não encontrado." });
  const disp = req.body.disponivel !== undefined ? Boolean(req.body.disponivel) : !prod.disponivel;
  prod.disponivel = disp;
  prod.ativo = disp;
  salvarDB(db);
  res.json({ ok: true, produto: prod });
}
app.patch("/api/admin/produtos/:id/disponibilidade", autenticar, toggleDisponibilidadeProduto);
app.patch("/api/admin/produtos/:id/toggle", autenticar, toggleDisponibilidadeProduto);

// Adicionais
app.put("/api/admin/adicionais", autenticar, (req, res) => {
  const db = carregarDB();
  const tenant = obterTenant(db, req.tenantSlug);
  tenant.adicionais = Array.isArray(req.body.adicionais) ? req.body.adicionais : [];
  salvarDB(db);
  res.json({ ok: true, adicionais: tenant.adicionais });
});

// Fluxo de caixa
app.post("/api/admin/fluxo-caixa", autenticar, (req, res) => {
  const db = carregarDB();
  const tenant = obterTenant(db, req.tenantSlug);
  const lanc = {
    id: req.body.id || `fc-${Date.now()}`,
    tipo: req.body.tipo === "saida" ? "saida" : "entrada",
    valor: Number(req.body.valor || 0),
    pagamento: String(req.body.pagamento || "Pix"),
    categoria: String(req.body.categoria || "Geral"),
    descricao: String(req.body.descricao || "Lançamento"),
    dataHoraLocal: req.body.dataHoraLocal || new Date().toISOString(),
    origem: String(req.body.origem || "manual"),
    timestamp: req.body.timestamp || new Date().toISOString()
  };
  tenant.fluxoCaixa.unshift(lanc);
  salvarDB(db);
  res.status(201).json({ ok: true, lancamento: lanc });
});

app.delete("/api/admin/fluxo-caixa/:id", autenticar, (req, res) => {
  const db = carregarDB();
  const tenant = obterTenant(db, req.tenantSlug);
  tenant.fluxoCaixa = tenant.fluxoCaixa.filter(l => String(l.id) !== String(req.params.id));
  salvarDB(db);
  res.json({ ok: true });
});

// Entrega
app.put("/api/admin/entrega", autenticar, (req, res) => {
  const db = carregarDB();
  const tenant = obterTenant(db, req.tenantSlug);
  tenant.loja.entregaAtiva = req.body.entregaAtiva !== false;
  tenant.loja.tempoEntrega = String(req.body.tempoEntrega || tenant.loja.tempoEntrega || "");
  tenant.loja.raioMaximoKm = Number(req.body.raioMaximoKm || 10);
  if (req.body.tarifaKm) tenant.loja.tarifaKm = req.body.tarifaKm;
  if (Array.isArray(req.body.faixasEntrega)) tenant.faixasEntrega = req.body.faixasEntrega;
  salvarDB(db);
  res.json({ ok: true, loja: tenant.loja, faixasEntrega: tenant.faixasEntrega });
});

// Usuários
app.post("/api/admin/usuarios", autenticar, (req, res) => {
  const db = carregarDB();
  const tenant = obterTenant(db, req.tenantSlug);
  const usuario = String(req.body.usuario || "").trim().toLowerCase();
  const senha = String(req.body.senha || "");
  const nome = String(req.body.nome || usuario).trim();
  const role = req.body.role === "operador" ? "operador" : "admin";

  if (usuario.length < 3 || senha.length < 4) {
    return res.status(400).json({ erro: "Usuário (mín. 3) e senha (mín. 4) obrigatórios." });
  }
  if (tenant.usuarios.some(u => u.usuario === usuario)) {
    return res.status(409).json({ erro: "Login já cadastrado." });
  }

  tenant.usuarios.push({ usuario, nome, role, senhaHash: hashSenha(senha) });
  salvarDB(db);
  res.status(201).json({ ok: true, usuario, nome, role });
});

// Rota amigável multi-tenant: /:slug -> index.html
app.get("/:slug", (req, res, next) => {
  const seg = req.params.slug.toLowerCase();
  if (["api", "uploads", "admin.html", "index.html", "favicon.ico"].includes(seg) || seg.includes(".")) {
    return next();
  }
  const indexPath = path.join(__dirname, "index.html");
  if (fs.existsSync(indexPath)) return res.sendFile(indexPath);
  next();
});

app.listen(PORT, () => {
  console.log(`Servidor rodando em http://localhost:${PORT}`);
  console.log(`Cardápio: http://localhost:${PORT}/?loja=default`);
  console.log(`Admin:    http://localhost:${PORT}/admin.html`);
  console.log(`Login padrão: usuario="gloria" | senha="1234"`);
});
