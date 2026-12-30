-- Arquivos originais enviados para classificação de NCM (planilhas, PDFs,
-- fotos). Bucket privado e sem policies de propósito: só o servidor
-- (service role) lê e grava, e o download passa por link temporário gerado
-- para usuário logado (src/lib/arquivos.functions.ts).
insert into storage.buckets (id, name, public, file_size_limit)
values ('arquivos-classificacao', 'arquivos-classificacao', false, 52428800)
on conflict (id) do update
  set public = false,
      file_size_limit = excluded.file_size_limit;
