"""Fala de um video ou audio em JSON, com os tempos. Uso: python transcrever.py arquivo saida.json [idioma]

faster-whisper: na placa de video o modelo grande (large-v3-turbo); sem placa, o small. O modelo baixa sozinho na 1a vez.
"""
import json
import os
import sys

# As DLLs da NVIDIA que vieram pelo pip nao estao no PATH do Windows.
if os.name == "nt":
    import importlib.util
    spec = importlib.util.find_spec("nvidia")
    for base in (spec.submodule_search_locations if spec else []):
        for nome in os.listdir(base):
            pasta = os.path.join(base, nome, "bin")
            if os.path.isdir(pasta):
                os.add_dll_directory(pasta)
                os.environ["PATH"] = pasta + os.pathsep + os.environ["PATH"]

from faster_whisper import BatchedInferencePipeline, WhisperModel  # noqa: E402


def transcrever(modelo, aparelho, conta, arquivo, idioma):
    m = BatchedInferencePipeline(WhisperModel(modelo, device=aparelho, compute_type=conta))
    trechos, info = m.transcribe(arquivo, language=idioma or None, batch_size=8 if aparelho == "cuda" else 4, vad_filter=True, without_timestamps=False)
    return [[round(t.start, 2), round(t.end, 2), t.text.strip()] for t in trechos if t.text.strip()], info


def main():
    arquivo, saida = sys.argv[1], sys.argv[2]
    idioma = sys.argv[3] if len(sys.argv) > 3 else ""
    erro = None
    for modelo, aparelho, conta in (("large-v3-turbo", "cuda", "int8_float16"), ("small", "cpu", "int8")):
        try:
            trechos, info = transcrever(modelo, aparelho, conta, arquivo, idioma)
            break
        except Exception as e:  # sem placa, sem memoria ou sem CUDA: cai para o processador
            erro = e
    else:
        raise erro
    with open(saida, "w", encoding="utf-8") as f:
        json.dump({"idioma": info.language, "certeza": round(info.language_probability, 2), "modelo": modelo, "aparelho": aparelho, "trechos": trechos}, f, ensure_ascii=False)


main()
