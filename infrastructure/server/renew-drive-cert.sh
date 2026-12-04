#!/bin/sh
# Renews the Let's Encrypt certificate (webroot via the running web container), re-applies the
# key permission the non-root nginx (uid/gid 101) needs, and reloads nginx.
# Install: /usr/local/bin/renew-drive-cert.sh (chmod 700) + the systemd units in this folder.
set -e
DOMAIN="${DOMAIN:-drive.harsh-yadav.in}"
docker run --rm -v /etc/letsencrypt:/etc/letsencrypt -v /var/www/certbot:/var/www/certbot \
  certbot/certbot renew --webroot -w /var/www/certbot --quiet
chgrp -R 101 /etc/letsencrypt/live /etc/letsencrypt/archive
chmod 640 /etc/letsencrypt/archive/"$DOMAIN"/privkey*.pem
cd /opt/personal-drive && docker compose exec -T web nginx -s reload
