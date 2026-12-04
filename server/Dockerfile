# Сглобяване (от главната папка на проекта):
#   docker build -f server/Dockerfile -t pon-karta-server .
# Пускане:
#   docker run -d --name pon-karta -p 8080:8080 -e PON_PASSWORD=вашата-парола -v pon-karta-data:/data pon-karta-server
FROM node:20-alpine
WORKDIR /app
COPY google-apps-script/Code.gs google-apps-script/Code.gs
COPY server/pon-karta-server.js server/pon-karta-server.js
COPY app/src/main/assets/www www
ENV PORT=8080 DATA_DIR=/data WWW_DIR=/app/www TZ_NAME=Europe/Sofia
VOLUME /data
EXPOSE 8080
CMD ["node", "server/pon-karta-server.js"]
