#!/bin/bash
set -e

# The media bucket. In CDP the backend will write to it from spec 002 and the frontend reads it.
# Versioning is on, as in every CDP environment.
aws s3 mb s3://innovation-hub-media
aws s3api put-bucket-versioning --bucket innovation-hub-media \
  --versioning-configuration Status=Enabled

# Made-up fixture media only: a plain grey 8 x 8 pixel image, written out here as base64 so no
# image file is committed to this public repo.
base64 -d > /tmp/sample.jpg <<'IMAGE'
/9j/4AAQSkZJRgABAQAASABIAAD/4QBMRXhpZgAATU0AKgAAAAgAAYdpAAQAAAABAAAAGgAAAAAA
A6ABAAMAAAABAAEAAKACAAQAAAABAAAACKADAAQAAAABAAAACAAAAAD/7QA4UGhvdG9zaG9wIDMu
MAA4QklNBAQAAAAAAAA4QklNBCUAAAAAABDUHYzZjwCyBOmACZjs+EJ+/8AAEQgACAAIAwEiAAIR
AQMRAf/EAB8AAAEFAQEBAQEBAAAAAAAAAAABAgMEBQYHCAkKC//EALUQAAIBAwMCBAMFBQQEAAAB
fQECAwAEEQUSITFBBhNRYQcicRQygZGhCCNCscEVUtHwJDNicoIJChYXGBkaJSYnKCkqNDU2Nzg5
OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6g4SFhoeIiYqSk5SVlpeYmZqio6Slpqeo
qaqys7S1tre4ubrCw8TFxsfIycrS09TV1tfY2drh4uPk5ebn6Onq8fLz9PX29/j5+v/EAB8BAAMB
AQEBAQEBAQEAAAAAAAABAgMEBQYHCAkKC//EALURAAIBAgQEAwQHBQQEAAECdwABAgMRBAUhMQYS
QVEHYXETIjKBCBRCkaGxwQkjM1LwFWJy0QoWJDThJfEXGBkaJicoKSo1Njc4OTpDREVGR0hJSlNU
VVZXWFlaY2RlZmdoaWpzdHV2d3h5eoKDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5
usLDxMXGx8jJytLT1NXW19jZ2uLj5OXm5+jp6vLz9PX29/j5+v/bAEMABgYGBgYGCgYGCg4KCgoO
Eg4ODg4SFxISEhISFxwXFxcXFxccHBwcHBwcHCIiIiIiIicnJycnLCwsLCwsLCwsLP/bAEMBBwcH
CwoLEwoKEy4fGh8uLi4uLi4uLi4uLi4uLi4uLi4uLi4uLi4uLi4uLi4uLi4uLi4uLi4uLi4uLi4u
Li4uLv/dAAQAAf/aAAwDAQACEQMRAD8AKKKKAP/Z
IMAGE
aws s3 cp /tmp/sample.jpg s3://innovation-hub-media/fixtures/sample.jpg --content-type image/jpeg
rm /tmp/sample.jpg

# CDP's uploader, which scans uploaded content packages before delivering them to the media
# bucket: its quarantine bucket, queues and session table, as in the uploader's own local set-up.
# Its mock scanner learns of each new file from the quarantine bucket's notices on mock-clamav.
aws s3 mb s3://cdp-uploader-quarantine
aws sqs create-queue --queue-name cdp-clamav-results
aws sqs create-queue --queue-name cdp-uploader-scan-results-callback.fifo \
  --attributes '{"FifoQueue":"true","ContentBasedDeduplication":"true"}'
aws sqs create-queue --queue-name cdp-uploader-download-requests
aws sqs create-queue --queue-name mock-clamav
aws s3api put-bucket-notification-configuration --bucket cdp-uploader-quarantine \
  --notification-configuration '{"QueueConfigurations":[{"QueueArn":"arn:aws:sqs:eu-west-2:000000000000:mock-clamav","Events":["s3:ObjectCreated:*"]}]}'
aws dynamodb create-table --table-name cdp-uploader-session \
  --attribute-definitions AttributeName=id,AttributeType=S \
  --key-schema AttributeName=id,KeyType=HASH \
  --provisioned-throughput ReadCapacityUnits=1,WriteCapacityUnits=1
aws dynamodb update-time-to-live --table-name cdp-uploader-session \
  --time-to-live-specification Enabled=true,AttributeName=expiresAt
