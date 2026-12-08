import json
import unittest
from unittest.mock import patch

import app as sensor_app


class FakeCollection:
    def __init__(self):
        self.inserted = []

    def insert_one(self, document):
        self.inserted.append(document.copy())
        return type("InsertResult", (), {"inserted_id": "reading-1"})()


class FakeRedis:
    def __init__(self):
        self.values = {}

    def set(self, key, value, ex=None):
        self.values[key] = value


class SensorApiTests(unittest.TestCase):
    def setUp(self):
        self.client = sensor_app.app.test_client()
        self.collection = FakeCollection()
        self.redis = FakeRedis()
        self.mongo_patch = patch.object(sensor_app, "mongo_collection", self.collection)
        self.redis_patch = patch.object(sensor_app, "redis_client", self.redis)
        self.mongo_patch.start()
        self.redis_patch.start()
        self.addCleanup(self.mongo_patch.stop)
        self.addCleanup(self.redis_patch.stop)

    def test_accepts_json_and_saves_to_mongo_and_redis(self):
        response = self.client.post(
            "/sensor-data",
            json={"device_id": "esp32-01", "temperature": 24.5},
        )

        self.assertEqual(response.status_code, 201)
        self.assertEqual(len(self.collection.inserted), 1)
        self.assertIn("received_at", self.collection.inserted[0])
        self.assertEqual(response.json["data"]["_id"], "reading-1")
        self.assertIn(sensor_app.CACHE_KEY, self.redis.values)
        self.assertEqual(json.loads(self.redis.values[sensor_app.CACHE_KEY])["temperature"], 24.5)

    def test_rejects_non_object_or_empty_payload(self):
        for payload in ([], {}):
            with self.subTest(payload=payload):
                response = self.client.post("/sensor-data", json=payload)
                self.assertEqual(response.status_code, 400)

        self.assertEqual(self.collection.inserted, [])

    def test_rejects_history_limit_outside_supported_range(self):
        response = self.client.get("/sensor-data/history?limit=100")
        self.assertEqual(response.status_code, 400)


if __name__ == "__main__":
    unittest.main()
