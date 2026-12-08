import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import Avalon from '../src/index.js';
import { iniciarFakeGateway, REQUEST_ID_DO_FAKE, REQUEST_ID_ERRO_500, UUID_INEXISTENTE } from './fake-gateway.js';

let fake: Awaited<ReturnType<typeof iniciarFakeGateway>>;
beforeAll(async () => {
  fake = await iniciarFakeGateway();
});
afterAll(async () => {
  await fake.fechar();
});

const novo = () => new Avalon({ apiKey: 'gov_teste', baseURL: fake.url });

describe('RN-SDK-05 · feedback espelha a rota campo a campo', () => {
  it('envia POST /v1/feedback autenticado com request_id e valor — sem peso quando omitido — e devolve o corpo do 201', async () => {
    const criado = await novo().feedback.create({ requestId: REQUEST_ID_DO_FAKE, valor: 1 });
    const ultima = fake.ultima();
    expect(ultima.metodo).toBe('POST');
    expect(ultima.rota).toBe('/v1/feedback');
    expect(ultima.headers.authorization).toBe('Bearer gov_teste');
    expect(ultima.corpo).toEqual({ request_id: REQUEST_ID_DO_FAKE, valor: 1 });
    expect((criado as { logId: string }).logId).toBe(REQUEST_ID_DO_FAKE);
  });

  it('peso presente entra no corpo', async () => {
    await novo().feedback.create({ requestId: REQUEST_ID_DO_FAKE, valor: -1, peso: 0.5 });
    expect(fake.ultima().corpo).toEqual({ request_id: REQUEST_ID_DO_FAKE, valor: -1, peso: 0.5 });
  });

  it('404 do gateway chega cru', async () => {
    const capturado = await novo()
      .feedback.create({ requestId: UUID_INEXISTENTE, valor: 1 })
      .then(() => null, (e: unknown) => e);
    expect((capturado as { status?: number }).status).toBe(404);
  });

  it('valor fora da faixa NÃO é validado no cliente: a requisição SAI e o 400 do gateway chega cru', async () => {
    const capturado = await novo()
      .feedback.create({ requestId: REQUEST_ID_DO_FAKE, valor: 20 })
      .then(() => null, (e: unknown) => e);
    expect((capturado as { status?: number }).status).toBe(400);
    // A prova de que o SDK não validou: o fake RECEBEU valor 20.
    expect(fake.ultima().corpo?.valor).toBe(20);
  });

  it('valor não-inteiro NÃO é validado no cliente: fake recusa com 400 valor_invalido (fidelidade a validacao.ts)', async () => {
    const capturado = await novo()
      .feedback.create({ requestId: REQUEST_ID_DO_FAKE, valor: 0.5 })
      .then(() => null, (e: unknown) => e);
    const erroApi = capturado as { status?: number; error?: unknown; message?: string };
    expect(erroApi.status).toBe(400);
    expect(JSON.stringify({ error: erroApi.error, message: erroApi.message })).toContain('valor_invalido');
  });

  it('valor não-inteiro (0.5): mensagem ESPECÍFICA ao cliente, como no núcleo (Fix I6 da revisão final)', async () => {
    const capturado = await novo()
      .feedback.create({ requestId: REQUEST_ID_DO_FAKE, valor: 0.5 })
      .then(() => null, (e: unknown) => e);
    const erroApi = capturado as { status?: number; error?: { erro: { codigo: string; mensagem: string } } };
    expect(erroApi.status).toBe(400);
    expect(erroApi.error?.erro.codigo).toBe('valor_invalido');
    // Fix I6 da revisão final ("Logs idênticos à Portkey"): o núcleo passa
    // `mensagemAoCliente` ESPECÍFICA (a regra em si) para valor_invalido —
    // não mais a genérica de politicaDeForma sem 3º argumento.
    expect(erroApi.error?.erro.mensagem).toBe('valor deve ser um inteiro entre -10 e 10.');
  });

  it('peso fora de 0..1 NÃO é validado no cliente: fake recusa com 400 peso_invalido e mensagem ESPECÍFICA', async () => {
    const capturado = await novo()
      .feedback.create({ requestId: REQUEST_ID_DO_FAKE, valor: 1, peso: 1.5 })
      .then(() => null, (e: unknown) => e);
    const erroApi = capturado as { status?: number; error?: { erro: { codigo: string; mensagem: string } } };
    expect(erroApi.status).toBe(400);
    expect(erroApi.error?.erro.codigo).toBe('peso_invalido');
    // Fix I6 da revisão final: mesmo racional do valor_invalido acima.
    expect(erroApi.error?.erro.mensagem).toBe('peso deve ser um número entre 0 e 1.');
  });

  it('peso 0 é aceito — soma de pesos zero é "sem amostra", não erro (validacao.ts)', async () => {
    const criado = await novo().feedback.create({ requestId: REQUEST_ID_DO_FAKE, valor: 1, peso: 0 });
    expect(fake.ultima().corpo).toEqual({ request_id: REQUEST_ID_DO_FAKE, valor: 1, peso: 0 });
    expect((criado as { peso: number }).peso).toBe(0);
  });

  it('F5: retry desligado no feedback — o 500 chega cru e o fake recebe EXATAMENTE 1 requisição', async () => {
    const capturado = await novo()
      .feedback.create({ requestId: REQUEST_ID_ERRO_500, valor: 1 })
      .then(() => null, (e: unknown) => e);
    expect((capturado as { status?: number }).status).toBe(500);
    expect(fake.contagemFeedback()).toBe(1);
  });
});

describe('RN-FE-09 · metadata opcional no feedback', () => {
  it('metadata presente entra no corpo, campo a campo', async () => {
    await novo().feedback.create({ requestId: REQUEST_ID_DO_FAKE, valor: 4, metadata: { _user: 'ana' } });
    expect(fake.ultima().corpo).toEqual({ request_id: REQUEST_ID_DO_FAKE, valor: 4, metadata: { _user: 'ana' } });
  });

  it('sem metadata, o campo não vai no corpo', async () => {
    await novo().feedback.create({ requestId: REQUEST_ID_DO_FAKE, valor: 4 });
    expect(fake.ultima().corpo).not.toHaveProperty('metadata');
  });

  /**
   * Fix M2 da revisão final ("Logs idênticos à Portkey"): o núcleo valida
   * `metadata` do feedback via `validarMetadataDefault` nas duas rotas
   * (objeto de strings, até 128 caracteres por valor, 400 metadata_invalida
   * com a frase genérica) — o fake não validava nada, deixando qualquer
   * corpo passar batido e o SDK nunca ver o 400 que o gateway real daria.
   */
  it('400 metadata_invalida chega cru quando metadata não é um objeto de strings', async () => {
    const capturado = await novo()
      .feedback.create({ requestId: REQUEST_ID_DO_FAKE, valor: 1, metadata: { origem: 42 as unknown as string } })
      .then(() => null, (e: unknown) => e);
    const erroApi = capturado as { status?: number; error?: { erro: { codigo: string; mensagem: string } } };
    expect(erroApi.status).toBe(400);
    expect(erroApi.error?.erro.codigo).toBe('metadata_invalida');
    // metadata_invalida continua com a frase GENÉRICA (Fix I6 só mudou
    // valor_invalido/peso_invalido).
    expect(erroApi.error?.erro.mensagem).toBe('A requisição não está no formato aceito pela sua organização.');
  });

  it('400 metadata_invalida chega cru quando um valor de metadata excede 128 caracteres', async () => {
    const capturado = await novo()
      .feedback.create({ requestId: REQUEST_ID_DO_FAKE, valor: 1, metadata: { _user: 'a'.repeat(129) } })
      .then(() => null, (e: unknown) => e);
    const erroApi = capturado as { status?: number; error?: { erro: { codigo: string } } };
    expect(erroApi.status).toBe(400);
    expect(erroApi.error?.erro.codigo).toBe('metadata_invalida');
  });

  it('a resposta 201 ecoa metadata — mesmo comportamento do núcleo real', async () => {
    const criado = await novo().feedback.create({
      requestId: REQUEST_ID_DO_FAKE, valor: 4, metadata: { _user: 'ana' },
    });
    expect((criado as { metadata?: Record<string, string> }).metadata).toEqual({ _user: 'ana' });
  });

  /**
   * N3(b) da re-revisão final do Bloco A: o núcleo real SEMPRE devolve
   * `metadata` na resposta 201 do POST /v1/feedback — objeto vazio quando o
   * campo não veio no corpo, nunca a chave ausente. O fake divergia: só
   * ecoava `metadata` quando presente na requisição.
   */
  it('sem metadata na requisição, a resposta 201 ainda traz metadata como objeto vazio — mesmo comportamento do núcleo real', async () => {
    const criado = await novo().feedback.create({ requestId: REQUEST_ID_DO_FAKE, valor: 4 });
    expect(criado).toHaveProperty('metadata');
    expect((criado as { metadata?: Record<string, string> }).metadata).toEqual({});
  });
});

describe('RN-TR-07/RN-TR-10 · feedback aceita traceId como alternativa a requestId', () => {
  const MENSAGENS = [{ role: 'user' as const, content: 'oi' }];

  it('traceId CONHECIDO (gravado de uma chamada) manda trace_id no corpo, sem request_id, e vira 201 ligado à requisição raiz', async () => {
    const cliente = new Avalon({ apiKey: 'gov_teste', baseURL: fake.url, traceId: 'trace-conhecido' });
    await cliente.chat.completions.create({ model: '@teste/gpt-4', messages: MENSAGENS });
    const criado = await cliente.feedback.create({ traceId: 'trace-conhecido', valor: 1 });
    const corpo = fake.ultima().corpo;
    expect(corpo).toEqual({ trace_id: 'trace-conhecido', valor: 1 });
    expect(corpo).not.toHaveProperty('request_id');
    expect((criado as { logId: string }).logId).toBe(REQUEST_ID_DO_FAKE);
  });

  it('requestId presente continua mandando request_id, sem trace_id (comportamento inalterado)', async () => {
    await novo().feedback.create({ requestId: REQUEST_ID_DO_FAKE, valor: 1 });
    const corpo = fake.ultima().corpo;
    expect(corpo).toEqual({ request_id: REQUEST_ID_DO_FAKE, valor: 1 });
    expect(corpo).not.toHaveProperty('trace_id');
  });

  it('os dois juntos chegam crus: 400 alvo_feedback_invalido com a frase genérica (o SDK não valida)', async () => {
    const capturado = await novo()
      .feedback.create({ requestId: REQUEST_ID_DO_FAKE, traceId: 'trace-x', valor: 1 })
      .then(() => null, (e: unknown) => e);
    const erroApi = capturado as { status?: number; error?: { erro: { codigo: string; mensagem: string } } };
    expect(erroApi.status).toBe(400);
    expect(erroApi.error?.erro.codigo).toBe('alvo_feedback_invalido');
    expect(erroApi.error?.erro.mensagem).toBe('A requisição não está no formato aceito pela sua organização.');
    expect(fake.ultima().corpo).toEqual({ request_id: REQUEST_ID_DO_FAKE, trace_id: 'trace-x', valor: 1 });
  });

  it('nenhum dos dois chega cru: 400 alvo_feedback_invalido', async () => {
    const capturado = await novo()
      .feedback.create({ valor: 1 })
      .then(() => null, (e: unknown) => e);
    const erroApi = capturado as { status?: number; error?: { erro: { codigo: string } } };
    expect(erroApi.status).toBe(400);
    expect(erroApi.error?.erro.codigo).toBe('alvo_feedback_invalido');
    expect(fake.ultima().corpo).toEqual({ valor: 1 });
  });

  it('traceId desconhecido: o mesmo 404 único de request_id inexistente', async () => {
    const capturado = await novo()
      .feedback.create({ traceId: 'trace-que-ninguem-gravou', valor: 1 })
      .then(() => null, (e: unknown) => e);
    const erroApi = capturado as { status?: number; error?: { erro: { codigo: string; mensagem: string } } };
    expect(erroApi.status).toBe(404);
    expect(erroApi.error?.erro.codigo).toBe('nao_encontrado');
    expect(erroApi.error?.erro.mensagem).toBe('Recurso não encontrado.');
  });

  // S1 (revisão final do Bloco C): a ordem do núcleo é forma do alvo →
  // valor → peso → metadata → busca. O fake respondia o 404 do trace
  // desconhecido ANTES de validar o resto — mais falante que o núcleo (o 404
  // só existe para um corpo que já passou na forma inteira).
  it('trace desconhecido + valor inválido: 400 valor_invalido (a forma vem antes da busca, como no núcleo)', async () => {
    const capturado = await novo()
      .feedback.create({ traceId: 'trace-que-ninguem-gravou', valor: 99 })
      .then(() => null, (e: unknown) => e);
    const erroApi = capturado as { status?: number; error?: { erro: { codigo: string } } };
    expect(erroApi.status).toBe(400);
    expect(erroApi.error?.erro.codigo).toBe('valor_invalido');
  });

  it('trace desconhecido + peso ou metadata inválidos: 400 da forma, nunca o 404', async () => {
    for (const [extra, codigo] of [[{ peso: 2 }, 'peso_invalido'], [{ metadata: { k: 'x'.repeat(129) } }, 'metadata_invalida']] as const) {
      const capturado = await novo()
        .feedback.create({ traceId: 'trace-que-ninguem-gravou', valor: 1, ...extra })
        .then(() => null, (e: unknown) => e);
      const erroApi = capturado as { status?: number; error?: { erro: { codigo: string } } };
      expect(erroApi.status).toBe(400);
      expect(erroApi.error?.erro.codigo).toBe(codigo);
    }
  });

  it('request_id inexistente + valor inválido: 400 valor_invalido (mesma ordem)', async () => {
    const capturado = await novo()
      .feedback.create({ requestId: UUID_INEXISTENTE, valor: 99 })
      .then(() => null, (e: unknown) => e);
    const erroApi = capturado as { status?: number; error?: { erro: { codigo: string } } };
    expect(erroApi.status).toBe(400);
    expect(erroApi.error?.erro.codigo).toBe('valor_invalido');
  });

  // S2 (espelho do N3 do núcleo): a régua do trace_id é ASCII imprimível
  // (0x20–0x7E), 1..128 — acento e controle C1 também são fora da forma.
  it('traceId com acento ou controle C1 (\\u0085): 400 trace_id_invalido', async () => {
    for (const traceId of ['café', 'a\u0085b']) {
      const capturado = await novo()
        .feedback.create({ traceId, valor: 1 })
        .then(() => null, (e: unknown) => e);
      const erroApi = capturado as { status?: number; error?: { erro: { codigo: string } } };
      expect(erroApi.status, JSON.stringify(traceId)).toBe(400);
      expect(erroApi.error?.erro.codigo).toBe('trace_id_invalido');
    }
  });

  it('traceId fora da forma dos headers (vazio): 400 trace_id_invalido', async () => {
    const capturado = await novo()
      .feedback.create({ traceId: '', valor: 1 })
      .then(() => null, (e: unknown) => e);
    const erroApi = capturado as { status?: number; error?: { erro: { codigo: string } } };
    expect(erroApi.status).toBe(400);
    expect(erroApi.error?.erro.codigo).toBe('trace_id_invalido');
  });
});
