import json
import logging
import os
from datetime import UTC, datetime
from json import JSONDecodeError

from flask import Flask, jsonify, request
from flask_cors import CORS
from pymongo import DESCENDING, MongoClient
from pymongo.errors import PyMongoError
from redis import Redis
from redis.exceptions import RedisError


logging.basicConfig(level=os.getenv("LOG_LEVEL", "INFO"))
logger = logging.getLogger(__name__)

MONGO_URI = os.getenv("MONGO_URI", "mongodb://localhost:27017")
MONGO_DATABASE = os.getenv("MONGO_DATABASE", "taller_iot")
REDIS_URL = os.getenv("REDIS_URL", "redis://localhost:6379/0")
CACHE_KEY = "sensor:latest"
CACHE_TTL_SECONDS = 30
TEACHER_FIELDS = {
    "deviceId": "device_id",
    "temperatura": "temperature",
    "humedad": "humidity",
}

mongo_client = MongoClient(MONGO_URI, serverSelectionTimeoutMS=3000)
mongo_collection = mongo_client[MONGO_DATABASE]["sensor_readings"]
redis_client = Redis.from_url(REDIS_URL, decode_responses=True, socket_timeout=2)

app = Flask(__name__)
app.config["MAX_CONTENT_LENGTH"] = 16 * 1024
origins = [origin.strip() for origin in os.getenv(
    "CORS_ORIGINS",
    "http://localhost:8080,http://127.0.0.1:8080",
).split(",") if origin.strip()]
CORS(app, origins=origins)


def serialize(document):
    result = dict(document)
    if "_id" in result:
        result["_id"] = str(result["_id"])
    if isinstance(result.get("received_at"), datetime):
        received_at = result["received_at"]
        if received_at.tzinfo is None:
            received_at = received_at.replace(tzinfo=UTC)
        result["received_at"] = received_at.isoformat()
    return result


def normalize_reading(payload):
    """Map the workshop payload to the field names used by the dashboard."""
    document = dict(payload)
    for source, target in TEACHER_FIELDS.items():
        if target not in document and source in document:
            document[target] = document[source]

    if "water_level" not in document and "nivelAgua" in document:
        level = document["nivelAgua"]
        if isinstance(level, int) and not isinstance(level, bool) and 0 <= level <= 4:
            document["water_level"] = level * 25
    return document


@app.post("/sensor-data")
def receive_sensor_data():
    payload = request.get_json(silent=True)
    if not isinstance(payload, dict) or not payload:
        return jsonify(error="El cuerpo debe ser un objeto JSON no vacío."), 400

    document = {**normalize_reading(payload), "received_at": datetime.now(UTC)}
    try:
        result = mongo_collection.insert_one(document)
    except PyMongoError:
        logger.exception("No se pudo guardar la lectura en MongoDB")
        return jsonify(error="No se pudo guardar la lectura."), 503

    document["_id"] = result.inserted_id
    serialized = serialize(document)
    try:
        redis_client.set(CACHE_KEY, json.dumps(serialized), ex=CACHE_TTL_SECONDS)
    except RedisError:
        logger.warning("Redis no disponible; la lectura quedó guardada en MongoDB")

    return jsonify(message="Lectura recibida.", data=serialized), 201


@app.get("/sensor-data/latest")
def latest_sensor_data():
    try:
        cached = redis_client.get(CACHE_KEY)
        if cached:
            return jsonify(data=json.loads(cached), source="redis")
    except (RedisError, JSONDecodeError):
        logger.warning("No se pudo leer el caché de Redis; consultando MongoDB")

    try:
        document = mongo_collection.find_one(sort=[("received_at", DESCENDING)])
    except PyMongoError:
        logger.exception("No se pudo consultar MongoDB")
        return jsonify(error="No se pudo consultar el último dato."), 503

    return jsonify(data=serialize(document) if document else None, source="mongodb")


@app.get("/sensor-data/history")
def sensor_data_history():
    try:
        limit = int(request.args.get("limit", "10"))
    except ValueError:
        return jsonify(error="El parámetro limit debe ser un número."), 400
    if not 1 <= limit <= 50:
        return jsonify(error="El parámetro limit debe estar entre 1 y 50."), 400

    try:
        documents = list(
            mongo_collection.find().sort("received_at", DESCENDING).limit(limit)
        )
    except PyMongoError:
        logger.exception("No se pudo consultar el histórico en MongoDB")
        return jsonify(error="No se pudo consultar el histórico."), 503

    readings = [serialize(document) for document in documents]
    return jsonify(data=readings, count=len(readings))


@app.get("/health")
def health_check():
    status = {"api": "ok", "mongodb": "error", "redis": "error"}
    try:
        mongo_client.admin.command("ping")
        status["mongodb"] = "ok"
    except PyMongoError:
        pass
    try:
        redis_client.ping()
        status["redis"] = "ok"
    except RedisError:
        pass

    healthy = status["mongodb"] == "ok" and status["redis"] == "ok"
    return jsonify(status), 200 if healthy else 503


if __name__ == "__main__":
    app.run(host="0.0.0.0", port=int(os.getenv("PORT", "5000")))
