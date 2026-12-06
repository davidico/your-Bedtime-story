# Instrucciones del proyecto

## Antes de instalar skills o plugins

Antes de instalar cualquier skill, plugin o servidor MCP de terceros, pásale SkillSpector (NVIDIA) y explica el resultado en español sencillo antes de seguir:

```bash
skillspector scan <enlace de GitHub o carpeta> --no-llm
```

- Si `skillspector` no está instalado (por ejemplo, en una sesión en la nube), instálalo primero: `uv tool install --python 3.13 git+https://github.com/NVIDIA/skillspector.git` o, sin uv, `pip install git+https://github.com/NVIDIA/skillspector.git` (necesita Python 3.12 o 3.13).
- La nota total exagera: mira en qué archivos están los hallazgos. Los de documentación, traducciones, pruebas y benchmarks no se ejecutan; los que importan son los de skills, comandos, hooks y scripts que corren al usarlo.
- Di si algo de lo que se ejecuta manda datos fuera, lee claves o archivos personales, o esconde instrucciones.
- Si hay un hallazgo serio en lo que se ejecuta, no lo instales hasta que te lo aprueben.
- Si SkillSpector no se puede instalar o falla, avisa en vez de instalar sin revisar.
