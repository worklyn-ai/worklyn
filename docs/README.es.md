<p align="center">
  <a href="https://www.worklyn.team"><img src="images/hero.png" alt="Worklyn: tu cocina de IA. Los agentes de IA planifican, construyen y revisan el trabajo en tus propias máquinas; nada se publica sin tu aprobación." width="860"></a>
</p>

<h1 align="center">Worklyn</h1>

<p align="center">
  <b>Tu equipo de desarrollo con IA: Claude Code, Codex y Gemini CLI planifican, construyen y prueban.<br>Tú apruebas cada paso.</b>
</p>

<p align="center">
  <a href="https://www.npmjs.com/package/worklyn"><img src="https://img.shields.io/npm/v/worklyn" alt="npm"></a>
  <a href="https://github.com/worklyn-ai/worklyn/actions/workflows/ci.yml"><img src="https://github.com/worklyn-ai/worklyn/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <a href="../LICENSE"><img src="https://img.shields.io/badge/license-Apache--2.0-blue" alt="Licencia: Apache-2.0"></a>
  <a href="https://github.com/worklyn-ai/worklyn/stargazers"><img src="https://img.shields.io/github/stars/worklyn-ai/worklyn?style=social" alt="Estrellas en GitHub"></a>
</p>

<p align="center">
  <a href="https://www.worklyn.team/#demo"><b>Prueba la demo en vivo</b></a> (en tu navegador, sin instalar nada)
  · <a href="https://www.worklyn.team">Sitio web</a>
  · <a href="https://www.worklyn.team/docs/getting-started">Documentación</a>
  · <a href="https://www.worklyn.team/changelog">Novedades</a>
</p>

```bash
npx worklyn        # arranca Worklyn en http://127.0.0.1:5690
```

Das un objetivo y un gestor de IA lo planifica. Agentes especialistas lo construyen en tus propias máquinas, un revisor de IA y una comprobación de seguridad lo repasan, y **nada se fusiona ni se publica hasta que una persona dice sí**: en la app o con un toque en Telegram.

## Por qué Worklyn

Una IA de programación en una caja de chat es un cocinero muy rápido. Worklyn es la cocina alrededor:

- **Un equipo, no un chat.** Un gestor planifica, los especialistas (backend, frontend, QA, seguridad o los que tú describas) trabajan en paralelo, y ves cada línea que leen, escriben y ejecutan.
- **Todas las IA que tengas.** Claude Code, Codex y Gemini CLI, conectadas con tus propias cuentas. Mézclalas: planifica con una, construye con otra y deja que una tercera revise.
- **Las personas siguen al mando.** Los planes esperan aprobación, cada cambio se revisa línea por línea y cada intento se conserva. El trabajo aprobado sale como pull request desde tu propia cuenta de git.
- **Tus máquinas, tu código.** Autoalojado y de código abierto. Cada PC, portátil o servidor que añadas ejecuta agentes; el trabajo sobrevive a las suspensiones y a los reinicios.
- **Conectado a tus herramientas.** GitHub, GitLab, Jira, Linear, Notion, Sentry, Flow y cualquier servidor MCP; automatizaciones por horario, por webhook o por issue nuevo.

<table>
  <tr>
    <td width="50%"><img src="images/plan.png" alt="El plan propuesto para una tarea, esperando aprobación"><br><b>Aprueba el plan</b>: nada cambia hasta que dices sí.</td>
    <td width="50%"><img src="images/review.png" alt="Revisando los cambios de una tarea línea por línea"><br><b>Revisa línea por línea</b>: comenta cualquier línea y devuélvela.</td>
  </tr>
  <tr>
    <td colspan="2"><img src="images/telegram-approval.png" alt="La página de aprobaciones y la misma aprobación en Telegram"><br><b>Aprueba donde estés</b>: la misma decisión en la app o con un toque en Telegram.</td>
  </tr>
</table>

> ⭐ **Si Worklyn te resulta útil, una estrella ayuda a que más gente lo encuentre.** Las preguntas y las ideas son bienvenidas en [Discussions](https://github.com/worklyn-ai/worklyn/discussions) y los errores en [Issues](https://github.com/worklyn-ai/worklyn/issues); si quieres ayudar a construirlo, mira [CONTRIBUTING.md](../CONTRIBUTING.md).

## Instalar

```bash
npx worklyn                # pruébalo: descarga y arranca Worklyn
npm install -g worklyn     # o instálalo y luego ejecuta: worklyn
```

Después abre http://127.0.0.1:5690, crea tu espacio de trabajo, añade un proyecto y dale un objetivo a tu equipo. Necesita Node 22.16+, git y una IA de programación conectada en cada máquina que ejecute agentes: [Claude Code](https://claude.com/claude-code), [Codex](https://developers.openai.com/codex/cli) o [Gemini CLI](https://github.com/google-gemini/gemini-cli) (ver [IA de programación](../README.md#coding-ais)).

**Docker** (solo el servidor; los agentes corren en los workers):

```bash
docker build -t worklyn .
docker run -p 5690:5690 -v worklyn-data:/data worklyn
```

`pnpm build` construye todo y el paquete de npm (la salida queda en `release/worklyn/`), incluido el paquete worker que tus compañeros instalan desde tu servidor. Las versiones se publican en npm desde GitHub (ver [Publicar](../README.md#releasing)).

### Ejecutar desde el código fuente (clonado de GitHub)

Necesitas **Node 22.16+**, **git** y una IA de programación conectada (ver arriba). pnpm llega con Node a través de Corepack; actívalo una vez:

```bash
corepack enable          # te da la versión de pnpm que fija este repositorio (o: npm install -g pnpm)
git clone https://github.com/worklyn-ai/worklyn.git
cd worklyn
pnpm install
pnpm build
pnpm worklyn             # añade --host 0.0.0.0 para que tus compañeros de la red puedan entrar
```

En Windows, si `corepack enable` dice que se deniega el acceso, abre la terminal como Administrador una vez, o usa `npm install -g pnpm`.

### Ejecutarlo en segundo plano

Para que el servidor o un worker siga en marcha sin una ventana de terminal y vuelva a arrancar al iniciar sesión:

```bash
worklyn service install server --host 0.0.0.0        # en el PC que ejecuta Worklyn
WORKLYN_WORKER_TOKEN=<credencial> worklyn service install worker --server http://<servidor>:5690
worklyn service status
worklyn service uninstall worker                      # o server
```

En Windows (PowerShell): `$env:WORKLYN_WORKER_TOKEN="<credencial>"; worklyn service install worker --server http://<servidor>:5690`. Desde un clon del código fuente, usa `pnpm worklyn service …`. Usa el Programador de tareas en Windows, launchd en macOS y systemd en Linux (ejecuta `loginctl enable-linger $USER` para que siga en marcha con la sesión cerrada). La credencial del worker se guarda en un archivo que solo tú puedes leer, nunca en la definición del servicio. Añade `--dry-run` para ver qué haría. Los registros están en `~/.worklyn-service/<server|worker>/`.

### HTTPS y acceso remoto

Worklyn habla HTTP simple; ponle HTTPS delante. Con HTTPS, todo el mundo puede instalar Worklyn como app y recibir notificaciones, las cookies de sesión se marcan como seguras y puedes entrar desde fuera de la oficina.

**Tailscale (recomendado: certificado de confianza, funciona desde cualquier lugar, nada abierto a internet).** Instala Tailscale en el PC del servidor y en los dispositivos de cada compañero, entra en la misma tailnet y luego, en el PC del servidor:

```bash
tailscale serve --bg http://127.0.0.1:5690
worklyn --public-url https://<pc-name>.<tailnet>.ts.net --trust-proxy
```

Tus compañeros abren `https://<pc-name>.<tailnet>.ts.net` y sus máquinas se conectan con `--server https://<pc-name>.<tailnet>.ts.net`.

**Caddy en tu red (un nombre como `worklyn.office.lan`).** En un `Caddyfile`:

```
worklyn.office.lan {
  tls internal
  reverse_proxy 127.0.0.1:5690
}
```

Luego `worklyn --public-url https://worklyn.office.lan --trust-proxy`. Con `tls internal`, cada ordenador tiene que confiar una vez en el certificado local de Caddy (`caddy trust`).

`--public-url` (o `WORKLYN_PUBLIC_URL`) es la dirección que abre la gente; `--trust-proxy` (`WORKLYN_TRUST_PROXY=true`) deja que Worklyn lea las cabeceras `X-Forwarded-*` del proxy. Más nombres van en `WORKLYN_ALLOWED_HOSTS`. Nunca publiques Worklyn en internet abierto sin un proxy que añada el inicio de sesión delante: Tailscale ya lo limita a tu tailnet.

### Usar Worklyn desde tu propia herramienta de IA (MCP)

En **Ajustes → Tus herramientas de IA**, crea un token y copia el comando que aparece, por ejemplo:

```bash
claude mcp add --transport http worklyn http://192.168.1.10:5690/mcp/worklyn --header "Authorization: Bearer wk_…"
```

Tu Claude Code (o cualquier herramienta MCP) puede entonces listar proyectos y tareas, leer el resultado de una tarea, darle una tarea a un agente y pedir cambios, como tú y con tu acceso. Aprobar, fusionar y borrar se quedan en Worklyn. El token sirve solo para este endpoint MCP, se guarda como hash y deja de funcionar cuando lo eliminas.

### Comandos del proyecto (worklyn.json)

Pon un `worklyn.json` en la raíz de tu repositorio para que los agentes preparen, prueben y ejecuten el proyecto igual cada vez:

```json
{
  "setup": "pnpm install",
  "test": "pnpm test",
  "dev": "pnpm dev",
  "previewUrl": "http://localhost:5173"
}
```

`setup` se ejecuta una vez en cada clon nuevo (y otra vez cuando cambian los lockfiles), así los agentes no gastan turnos instalando; a los agentes se les dice que usen `test` para comprobar su trabajo; **Probar** muestra `dev` y un enlace a `previewUrl`. Como esto se ejecuta en las máquinas de tus compañeros, nada se ejecuta hasta que el dueño del espacio de trabajo aprueba los comandos exactos en **Proyecto → Mapa → Comandos del proyecto**, y un archivo modificado necesita aprobarse de nuevo.

### Repositorios privados

Worklyn lee tu proyecto con **el git del ordenador donde se ejecuta**, sin pedir nada. Para un repositorio privado en GitHub, GitLab o un servidor privado, conecta una vez ese git, antes de añadir el proyecto:

```bash
git ls-remote https://github.com/tu-usuario/tu-repo.git   # inicia sesión cuando lo pida (Git Credential Manager)
# o, para GitHub:
gh auth login && gh auth setup-git
```

O añade el proyecto con su dirección SSH (`git@github.com:tu-usuario/tu-repo.git`) y una clave SSH en ese ordenador. Si no hay sesión iniciada, Worklyn muestra "could not read Username" con estos pasos.

---

Esta traducción cubre la presentación, los motivos y la instalación. El resto del documento está por ahora solo en inglés: [README en inglés](../README.md).
