# Estación IoT

Proyecto del Taller 5 de Bases de Datos No Relacionales. Recibe lecturas de un ESP32, las guarda en MongoDB y muestra su estado en un panel web. Redis mantiene en caché la lectura más reciente.

## Requisitos

- Docker Desktop con Docker Compose 2.22 o posterior.
- Para publicar el proyecto durante una presentación: `cloudflared`.
- Para enviar lecturas desde un dispositivo: ESP32 con conexión Wi-Fi.

## Iniciar el proyecto

Desde PowerShell, en la carpeta raíz del repositorio, ejecuta:

```powershell
docker compose up --build
```

Cuando los servicios estén listos, abre el panel en <http://localhost:8080>. La API también queda disponible localmente en el puerto 5000. Para comprobar las conexiones de base de datos, abre <http://localhost:8080/api/health>; MongoDB y Redis deben indicar `ok`.

Para detener los servicios, presiona `Ctrl+C` y ejecuta:

```powershell
docker compose down
```

MongoDB guarda los datos en el volumen `mongo_data`, que se conserva al detener los servicios. Para borrarlo, ejecuta `docker compose down -v`.

### Actualizar el frontend mientras se edita

Para sincronizar los cambios guardados sin reconstruir la imagen en cada edición, inicia el proyecto con:

```powershell
docker compose up --watch
```

Compose Watch sincroniza los archivos del frontend con el contenedor. Recarga el navegador para ver los cambios. Si ya iniciaste el proyecto sin `--watch`, detén esa ejecución con `Ctrl+C` antes de iniciar Watch.

## Enviar una lectura

La API recibe el formato indicado en el taller:

```json
{
  "deviceId": "esp32_1",
  "temperatura": 24.85,
  "humedad": 58.25,
  "nivelAgua": 2
}
```

En Postman, crea una solicitud `POST` a `http://localhost:8080/sensor-data`. Selecciona **Body → raw → JSON**, pega el objeto anterior y pulsa **Send**. La respuesta esperada es `201 Created`.

El endpoint también acepta los nombres `device_id`, `temperature`, `humidity` y `water_level`. Los campos adicionales del JSON se conservan. `nivelAgua` debe ser un entero entre 0 y 4; la API lo convierte a `water_level` en porcentaje: 0, 25, 50, 75 o 100.

## Rutas de la API

| Método | Ruta | Uso |
|---|---|---|
| `POST` | `/sensor-data` | Recibe una lectura, la guarda en MongoDB y actualiza Redis. |
| `GET` | `/api/sensor-data/latest` | Devuelve la última lectura desde Redis o, si la caché venció, desde MongoDB. |
| `GET` | `/api/sensor-data/history?limit=10` | Devuelve las lecturas más recientes. `limit` admite valores de 1 a 50. |
| `GET` | `/api/health` | Comprueba la conexión con MongoDB y Redis. |

El panel consulta las rutas de última lectura e histórico cada cinco segundos. Nginx sirve los archivos del frontend y reenvía `/api/` y `/sensor-data` al backend. Flask responde con `400` si el cuerpo no es un objeto JSON no vacío, y con `503` si no puede guardar o consultar los datos en MongoDB.

## Almacenamiento

MongoDB usa la base `taller_iot` y la colección `sensor_readings`. Cada documento conserva los campos enviados y agrega sus equivalentes normalizados (`device_id`, `temperature`, `humidity` y `water_level`), la fecha UTC de recepción (`received_at`) y el identificador `_id`.

Redis usa la clave `sensor:latest`. Su valor es el JSON de la lectura más reciente y vence después de 30 segundos. La caché acelera la consulta del dato actual; MongoDB conserva el histórico y sirve como respaldo si Redis no tiene una copia vigente.

## Componentes

- **ESP32:** envía una lectura JSON cada diez segundos. El ejemplo está en `examples/esp32_sender.ino` y genera valores simulados; reemplázalos por las mediciones del montaje.
- **Nginx:** entrega el panel y funciona como proxy entre el navegador, los clientes externos y Flask.
- **Backend:** API construida con Flask. Valida y normaliza las lecturas, y coordina MongoDB y Redis.
- **MongoDB:** almacena el histórico persistente.
- **Redis:** conserva temporalmente la última lectura.
- **Frontend:** presenta temperatura, humedad, nivel de agua, gráfico, histórico y alertas. La alerta de temperatura se activa sobre 30 °C y la de agua bajo 20 %.

## Arquitectura del sistema

El túnel de Cloudflare publica el servicio Nginx del computador anfitrión. Nginx sirve el panel y reenvía las solicitudes a la API; el backend se comunica con las dos bases de datos.

```mermaid
flowchart TB
    subgraph CLIENTES[Dispositivos y usuarios]
        ESP32[ESP32 y sensores]
        POSTMAN[Profesor usando Postman]
        BROWSER[Navegador]
    end

    TUNNEL[Cloudflare Quick Tunnel]

    subgraph HOST[Computador del grupo · Docker Compose]
        NGINX[Nginx · frontend y proxy]
        API[Backend Flask]
        MONGO[(MongoDB · histórico)]
        REDIS[(Redis · caché de 30 s)]
        NGINX --> API
        API -->|Guarda lecturas| MONGO
        API -->|Actualiza y consulta la última lectura| REDIS
        MONGO -->|Entrega el dato si la caché venció| API
    end

    ESP32 -->|POST /sensor-data| TUNNEL
    POSTMAN -->|POST /sensor-data| TUNNEL
    BROWSER -->|Panel y consultas| TUNNEL
    TUNNEL -->|Reenvía al puerto 8080| NGINX
    NGINX -->|Sirve el panel| BROWSER
```

## Arquitectura del software

```mermaid
flowchart TD
    subgraph FRONTEND[Frontend en el navegador]
        POLLING[Consulta cada 5 segundos]
        DISPLAY[Actualiza métricas, gráfico, alertas e histórico]
        POLLING --> DISPLAY
    end

    NGINX[Nginx · archivos estáticos y proxy]

    subgraph BACKEND[Backend Flask]
        RECEIVE[POST /sensor-data]
        VALIDATE[Valida el objeto JSON]
        NORMALIZE[Normaliza nombres y nivel de agua]
        SAVE[Agrega received_at y guarda la lectura]
        LATEST[GET última lectura]
        HISTORY[GET histórico · máximo 50]
        RECEIVE --> VALIDATE --> NORMALIZE --> SAVE
    end

    MONGO[(MongoDB · sensor_readings)]
    REDIS[(Redis · sensor:latest · TTL 30 s)]

    POLLING -->|GET /api/sensor-data/latest y /history| NGINX
    NGINX -->|Reenvía solicitudes| LATEST
    NGINX -->|Reenvía solicitudes| HISTORY
    NGINX -->|Reenvía POST| RECEIVE
    SAVE --> MONGO
    SAVE --> REDIS
    LATEST -->|Primero consulta| REDIS
    LATEST -->|Si la caché venció| MONGO
    LATEST --> DISPLAY
    HISTORY -->|Lee registros| MONGO
    HISTORY --> DISPLAY
```

## Presentar el proyecto con Cloudflare Tunnel

Primero inicia Docker Compose. En otra ventana de PowerShell, ejecuta:

```powershell
cloudflared tunnel --url http://localhost:8080
```

Cloudflare mostrará una URL `https://....trycloudflare.com`. Abre esa dirección para mostrar el panel. El endpoint obligatorio para Postman o el ESP32 es esa misma URL terminada en `/sensor-data`.

La dirección Quick Tunnel es temporal. Mantén abierta la terminal de `cloudflared` y deja Docker ejecutándose durante la demostración. Si reinicias el túnel, Cloudflare puede asignar una URL distinta.

## Configurar el ESP32

En `examples/esp32_sender.ino`, reemplaza `TU_WIFI` y `TU_PASSWORD` por las credenciales de la red a la que se conectará el ESP32. Para la presentación, inicia el Quick Tunnel, copia la URL que genera y configura `API_URL` con esa dirección más `/sensor-data`. Después carga el programa al ESP32. Si reinicias el Quick Tunnel y cambia la URL, actualiza `API_URL` y vuelve a cargar el programa.

El ejemplo valida el certificado HTTPS con el paquete integrado de certificados raíz del ESP32 y sincroniza la hora por NTP antes de enviar. Así el dispositivo puede enviar por el túnel desde cualquier red Wi-Fi con acceso a Internet.

El ejemplo envía valores simulados. Sustituye las variables de temperatura, humedad y nivel de agua por las lecturas de los sensores instalados.

## Pruebas del backend

Con Python y las dependencias de `backend/requirements.txt` instaladas, ejecuta:

```powershell
cd backend
python -m pip install -r requirements.txt
python -m unittest
```

El endpoint de recepción no requiere autenticación para permitir las pruebas del taller. No incluyas credenciales Wi-Fi ni contraseñas de bases de datos en el repositorio.
