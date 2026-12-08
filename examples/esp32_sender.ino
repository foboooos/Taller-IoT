#include <HTTPClient.h>
#include <WiFi.h>

const char* WIFI_SSID = "TU_WIFI";
const char* WIFI_PASSWORD = "TU_PASSWORD";
// Cambia la IP por la del computador donde corre Docker (o por la URL pública de la API).
const char* API_URL = "http://192.168.1.10:5000/sensor-data";

void setup() {
  Serial.begin(115200);
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
  Serial.print("Conectando a Wi-Fi");
  while (WiFi.status() != WL_CONNECTED) {
    delay(500);
    Serial.print(".");
  }
  Serial.println("\nWi-Fi conectado");
  randomSeed(analogRead(0));
}

void loop() {
  if (WiFi.status() == WL_CONNECTED) {
    // Valores simulados para probar el flujo. Reemplázalos por las lecturas físicas.
    const float temperature = random(220, 310) / 10.0;
    const float humidity = random(350, 801) / 10.0;
    const int waterLevel = random(0, 5);

    String payload = "{\"deviceId\":\"esp32_1\",\"temperatura\":";
    payload += String(temperature, 1);
    payload += ",\"humedad\":";
    payload += String(humidity, 1);
    payload += ",\"nivelAgua\":";
    payload += String(waterLevel);
    payload += "}";

    HTTPClient http;
    http.begin(API_URL);
    http.addHeader("Content-Type", "application/json");
    const int status = http.POST(payload);
    Serial.printf("POST /sensor-data -> %d\n", status);
    if (status > 0) Serial.println(http.getString());
    http.end();
  } else {
    Serial.println("Wi-Fi desconectado");
  }

  delay(10000);
}
