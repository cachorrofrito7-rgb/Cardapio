-- =============================================================================
-- schema.sql — Banco de dados Multi-tenant (PostgreSQL / Supabase)
-- Compatível com admin.html (admin_4.html), index.html e server.js
-- =============================================================================

-- Extensão para gerar UUIDs (já ativa na maioria dos projetos Postgres/Supabase)
CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- -----------------------------------------------------------------------------
-- 1. LOJAS (Tenants)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS tenants (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  slug            TEXT NOT NULL UNIQUE,               -- ex: 'default', 'pastel-do-gloria'
  nome            TEXT NOT NULL,
  subtitulo       TEXT DEFAULT 'Faça seu pedido online',
  cor_primaria    TEXT DEFAULT '#E11D2A',
  logo_url        TEXT DEFAULT 'loja-logo.jpg',
  tempo_entrega   TEXT DEFAULT '45 - 70 min',
  entrega_ativa   BOOLEAN NOT NULL DEFAULT TRUE,
  raio_maximo_km  INTEGER NOT NULL DEFAULT 10,
  taxa_base       NUMERIC(10,2) NOT NULL DEFAULT 5.00,
  tarifa_km       JSONB NOT NULL DEFAULT '{
    "1":4,"2":5,"3":6,"4":7,"5":8,"6":9,"7":10,"8":12,"9":14,"10":16
  }'::jsonb,
  impressora      JSONB NOT NULL DEFAULT '{
    "autoImprimirNovoPedido": false,
    "larguraPapel": "58mm",
    "copias": 1,
    "mostrarObservacoes": true
  }'::jsonb,
  criado_em       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  atualizado_em   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- -----------------------------------------------------------------------------
-- 2. FAIXAS DE ENTREGA (por km)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS faixas_entrega (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  ate_km      INTEGER NOT NULL CHECK (ate_km >= 1),
  taxa        NUMERIC(10,2) NOT NULL DEFAULT 0.00,
  UNIQUE (tenant_id, ate_km)
);

-- -----------------------------------------------------------------------------
-- 3. HORÁRIOS E PAUSAS PROGRAMADAS
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS horarios_loja (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  dia_semana  SMALLINT NOT NULL CHECK (dia_semana BETWEEN 0 AND 6), -- 0=Dom ... 6=Sáb
  nome_dia    TEXT NOT NULL,
  aberta      BOOLEAN NOT NULL DEFAULT TRUE,
  abre        TIME NOT NULL DEFAULT '18:00',
  fecha       TIME NOT NULL DEFAULT '23:00',
  UNIQUE (tenant_id, dia_semana)
);

CREATE TABLE IF NOT EXISTS pausas_programadas (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  data_pausa  DATE NOT NULL,
  motivo      TEXT NOT NULL DEFAULT 'Pausa programada',
  criado_em   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- -----------------------------------------------------------------------------
-- 4. USUÁRIOS DO PAINEL ADMIN
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS usuarios (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  usuario     TEXT NOT NULL,
  nome        TEXT NOT NULL,
  role        TEXT NOT NULL DEFAULT 'admin' CHECK (role IN ('admin', 'operador')),
  senha_hash  TEXT NOT NULL,
  criado_em   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, usuario)
);

-- -----------------------------------------------------------------------------
-- 5. PRODUTOS
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS produtos (
  id            TEXT PRIMARY KEY,
  tenant_id     UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  categoria     TEXT NOT NULL DEFAULT 'salgados', -- combos | salgados | doces | porcoes | bebidas
  nome          TEXT NOT NULL,
  descricao     TEXT DEFAULT '',
  imagem_url    TEXT DEFAULT '',
  preco_base    NUMERIC(10,2) NOT NULL DEFAULT 0.00,
  preco_unico   NUMERIC(10,2),
  tem_tamanhos  BOOLEAN NOT NULL DEFAULT FALSE,
  tamanhos      JSONB,                              -- ex: {"medio": 20, "big": 27}
  disponivel    BOOLEAN NOT NULL DEFAULT TRUE,
  ativo         BOOLEAN NOT NULL DEFAULT TRUE,
  criado_em     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  atualizado_em TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_produtos_tenant ON produtos(tenant_id);
CREATE INDEX IF NOT EXISTS idx_produtos_categoria ON produtos(tenant_id, categoria);

-- -----------------------------------------------------------------------------
-- 6. ADICIONAIS
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS adicionais (
  id          TEXT PRIMARY KEY,
  tenant_id   UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  nome        TEXT NOT NULL,
  tipo        TEXT NOT NULL DEFAULT 'salgado' CHECK (tipo IN ('salgado', 'doce')),
  preco       NUMERIC(10,2) NOT NULL DEFAULT 0.00,
  ativo       BOOLEAN NOT NULL DEFAULT TRUE,
  criado_em   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_adicionais_tenant ON adicionais(tenant_id);

-- -----------------------------------------------------------------------------
-- 7. PEDIDOS DA VITRINE
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS pedidos (
  id            TEXT PRIMARY KEY,                   -- ex: PED-123456
  tenant_id     UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  cliente_nome  TEXT NOT NULL,
  telefone      TEXT DEFAULT '',
  tipo_entrega  TEXT NOT NULL DEFAULT 'Entrega (Delivery)',
  endereco      TEXT DEFAULT '',
  pagamento     TEXT NOT NULL DEFAULT 'Pix',
  obs           TEXT DEFAULT '',
  itens         JSONB NOT NULL DEFAULT '[]'::jsonb,
  subtotal      NUMERIC(10,2) NOT NULL DEFAULT 0.00,
  taxa_entrega  NUMERIC(10,2) NOT NULL DEFAULT 0.00,
  total         NUMERIC(10,2) NOT NULL DEFAULT 0.00,
  status        TEXT NOT NULL DEFAULT 'novo',       -- novo | preparo | saiu | concluido | cancelado
  criado_em     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_pedidos_tenant_data ON pedidos(tenant_id, criado_em DESC);

-- -----------------------------------------------------------------------------
-- 8. FLUXO DE CAIXA
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS fluxo_caixa (
  id              TEXT PRIMARY KEY,                 -- ex: fc-1735600000000
  tenant_id       UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  tipo            TEXT NOT NULL CHECK (tipo IN ('entrada', 'saida')),
  valor           NUMERIC(10,2) NOT NULL CHECK (valor >= 0),
  pagamento       TEXT NOT NULL DEFAULT 'Pix',
  categoria       TEXT NOT NULL DEFAULT 'Geral',
  descricao       TEXT NOT NULL DEFAULT 'Lançamento',
  origem          TEXT NOT NULL DEFAULT 'manual',   -- manual | pedido
  data_hora_local TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  criado_em       TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_fluxo_tenant_data ON fluxo_caixa(tenant_id, criado_em DESC);

-- -----------------------------------------------------------------------------
-- 9. SEED INICIAL (tenant 'default')
-- -----------------------------------------------------------------------------
INSERT INTO tenants (slug, nome)
VALUES ('default', 'Pastel do Glória')
ON CONFLICT (slug) DO NOTHING;

-- Horários padrão para a loja 'default'
INSERT INTO horarios_loja (tenant_id, dia_semana, nome_dia, aberta, abre, fecha)
SELECT t.id, d.dia, d.nome, d.aberta, d.abre::time, d.fecha::time
FROM tenants t
CROSS JOIN (VALUES
  (0, 'Domingo',       true,  '18:00', '23:00'),
  (1, 'Segunda-feira', false, '18:00', '23:00'),
  (2, 'Terça-feira',   true,  '18:00', '23:00'),
  (3, 'Quarta-feira',  true,  '18:00', '23:00'),
  (4, 'Quinta-feira',  true,  '18:00', '23:00'),
  (5, 'Sexta-feira',   true,  '18:00', '23:59'),
  (6, 'Sábado',        true,  '18:00', '23:59')
) AS d(dia, nome, aberta, abre, fecha)
WHERE t.slug = 'default'
ON CONFLICT (tenant_id, dia_semana) DO NOTHING;

-- Adicionais padrão
INSERT INTO adicionais (id, tenant_id, nome, tipo, preco, ativo)
SELECT v.id, t.id, v.nome, v.tipo, v.preco, true
FROM tenants t
CROSS JOIN (VALUES
  ('adic-1', 'Catupiry',        'salgado', 5.00),
  ('adic-2', 'Cheddar',         'salgado', 5.00),
  ('adic-3', 'Chocolate Extra', 'doce',    6.00)
) AS v(id, nome, tipo, preco)
WHERE t.slug = 'default'
ON CONFLICT (id) DO NOTHING;
