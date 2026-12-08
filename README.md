# Taller 5 — Conexión IoT

Sistema de recepción y visualización de lecturas de un ESP32. Incluye dos proyectos independientes: una API en Flask y un panel web estático.

## Componentes

- **Backend:** Python + Flask. `POST /sensor-data` recibe objetos JSON y almacena cada lectura en MongoDB.
- **MongoDB:** persistencia del histórico; las últimas diez lecturas se consultan desde aquí.
- **Redis:** base de datos clave-valor usada como caché temporal (30 segundos) del dato más reciente. Si Redis no está disponible, el panel puede obtener la última lectura desde MongoDB.
- **Frontend:** HTML, CSS y JavaScript sin framework. Consulta el backend cada cinco segundos, presenta el último estado, el histórico, un gráfico de temperatura y alertas por umbral.

## Ejecutar localmente

Requisito: tener Docker Desktop con Docker Compose.

Desde la carpeta raíz del proyecto:

```bash
docker compose up --build
```

Después abre:

- Panel: <http://localhost:8080>
- API: <http://localhost:5000>
- Estado de servicios: <http://localhost:5000/health>

Para detener los servicios, ejecuta `docker compose down`. MongoDB conserva su información en el volumen `mongo_data`; no uses `docker compose down -v` salvo que quieras borrar ese histórico.

## Formato de datos y esquemas

La API acepta el formato indicado en el taller y lo normaliza para el panel. Los campos adicionales se conservan.

```json
{
  "deviceId": "esp32_1",
  "temperatura": 24.85,
  "humedad": 58.25,
  "nivelAgua": 2
}
```

`nivelAgua` es un entero de 0 a 4 y se convierte a `water_level` como porcentaje (0, 25, 50, 75 o 100). También se aceptan los nombres `device_id`, `temperature`, `humidity` y `water_level` para clientes que ya los usen. El backend agrega `received_at` (fecha UTC) e `_id` (identificador MongoDB).

Cada documento de `taller_iot.sensor_readings` conserva los datos recibidos y agrega los campos normalizados `device_id` (texto), `temperature` y `humidity` (números), `water_level` (porcentaje), `received_at` (fecha) e `_id`. Así MongoDB guarda el histórico completo y el panel usa una forma estable de los campos.

Redis usa la clave `sensor:latest`, con el JSON de la lectura más reciente como valor y un TTL de 30 segundos. Es adecuado para esta segunda base porque la consulta del valor actual es frecuente y reemplazable; MongoDB sigue siendo la fuente persistente del histórico.

## Enviar una lectura de prueba

Ejemplo en PowerShell:

```powershell
Invoke-RestMethod -Method Post `
  -Uri http://localhost:8080/api/sensor-data `
  -ContentType application/json `
  -Body '{"deviceId":"esp32_1","temperatura":24.85,"humedad":58.25,"nivelAgua":2}'
```

También se incluye `examples/esp32_sender.ino`, un ejemplo para ESP32 que envía datos cada diez segundos. Usa valores simulados para probar el flujo: cambia las credenciales Wi-Fi, la URL y las tres variables por las lecturas reales de tus sensores. Si el ESP32 está en la red local, reemplaza `localhost` por la IP local del computador que ejecuta Docker.

## API

| Método | Ruta | Descripción |
|---|---|---|
| `POST` | `/api/sensor-data` | Guarda una lectura JSON en MongoDB y actualiza la caché Redis. Responde `201`. |
| `GET` | `/api/sensor-data/latest` | Devuelve el último dato; indica si provino de Redis o MongoDB. |
| `GET` | `/api/sensor-data/history?limit=10` | Devuelve las últimas lecturas guardadas. `limit` acepta valores de 1 a 50. |
| `GET` | `/api/health` | Comprueba la conexión con MongoDB y Redis. |

Si el cuerpo enviado a `POST /sensor-data` no es un objeto JSON no vacío, la API responde `400`. Las lecturas se guardan antes de actualizar Redis, así que una caída de la caché no descarta datos ya recibidos.

Pruebas del backend (con sus dependencias instaladas):

```bash
cd backend
python -m pip install -r requirements.txt
python -m unittest
```

## Presentar con Cloudflare Tunnel

El túnel publica el panel y Nginx reenvía las rutas `/api/` al backend dentro de Docker; por eso basta con compartir una sola URL y el navegador no necesita conocer puertos internos.

1. Inicia los servicios desde la raíz del proyecto: `docker compose up --build`.
2. Comprueba `http://localhost:8080/api/health` y que MongoDB y Redis indiquen `ok`.
3. En otra terminal ejecuta `cloudflared tunnel --url http://localhost:8080`.
4. Comparte la dirección `https://....trycloudflare.com` que aparece en la terminal. El endpoint para enviar lecturas será `https://....trycloudflare.com/api/sensor-data`.
5. Mantén el computador, Docker y `cloudflared` funcionando durante la presentación. La URL Quick Tunnel es temporal y puede cambiar al reiniciar el túnel.

En el ESP32, cambia `API_URL` por la URL pública completa terminada en `/api/sensor-data`. Para probar desde PowerShell con la URL pública, usa la misma llamada de ejemplo y reemplaza `localhost:8080` por el dominio del túnel.

No hay autenticación en el endpoint de recepción para que el ESP32 y el profesor puedan enviar lecturas directamente. No publiques credenciales Wi-Fi ni contraseñas de bases de datos.

No hay autenticación en el endpoint de recepción para que el ESP32 y el profesor puedan enviar lecturas directamente. Antes de exponer la API a Internet, limita el acceso o añade autenticación/rate limiting. No subas credenciales Wi-Fi ni cadenas de conexión con contraseñas al repositorio.

## Arquitectura del sistema

Describe los nodos y las comunicaciones físicas/lógicas del despliegue: el sensor origina las lecturas, la API procesa solicitudes HTTP, MongoDB conserva los datos, Redis acelera la consulta del último valor y el navegador presenta el panel.

```mermaid
flowchart LR
    Sensor[ESP32 + sensores] -->|HTTP POST cada 10 s| API[Backend Flask]
    Navegador[Frontend en navegador] -->|HTTP GET cada 5 s| API
    API -->|Escritura y consultas históricas| Mongo[(MongoDB)]
    API -->|Caché de última lectura| Redis[(Redis)]
    API -->|JSON| Navegador
```

## Arquitectura del software

Describe cómo se organizan las responsabilidades y las dependencias dentro de la solución; no representa máquinas ni ubicación física. El backend separa el flujo de recepción, la persistencia histórica y la lectura rápida. El frontend obtiene la API y transforma la respuesta en métricas, alertas, gráfico y tabla.

```mermaid
flowchart TD
    subgraph Frontend
        Polling[Polling cada 5 s] --> APIClient[Cliente HTTP]
        APIClient --> Render[Render de métricas y alertas]
        APIClient --> History[Gráfico y tabla histórica]
    end
    subgraph Backend
        Routes[Flask: rutas y validación JSON] --> Receive[Recepción de lecturas]
        Routes --> Query[Consulta latest e histórico]
        Receive --> MongoWrite[Inserción MongoDB]
        Receive --> CacheWrite[Actualización Redis]
        Query --> CacheRead[Lectura Redis con fallback]
        Query --> MongoRead[Consulta MongoDB]
    end
    APIClient --> Routes
    MongoWrite --> Mongo[(Colección sensor_readings)]
    MongoRead --> Mongo
    CacheWrite --> Redis[(Clave sensor:latest)]
    CacheRead --> Redis
```

## Ajustes para la presentación

- En `frontend/app.js`, cambia `TEMPERATURE_LIMIT` y `LOW_WATER_LIMIT` para ajustar las alertas.
- En `examples/esp32_sender.ino`, reemplaza las credenciales, dirección de API y valores simulados por los del montaje del grupo.
- Explica que MongoDB es la fuente persistente, mientras que Redis evita consultar MongoDB para cada lectura del dato actual.
