# Legacy PHP 5.6 runtime for the CodeIgniter apps moved from Niagahoster (KOSIPA, TOKO, Gudang): db-migration-niagahoster-to-178.
# Extensions and php.ini values copied from srv149 (/opt/alt/php56, `php -m` / `php -i`, 19 Dec 2026). PHP 5.6 is EOL: the container
# only isolates it better than shared hosting did; retiring it belongs to the Next.js programme.
FROM php:5.6-apache
# Debian stretch is archived and its keys expired: stretch-apt-verified.sh checks the signatures with gpgv first.
COPY stretch-apt-verified.sh /usr/local/sbin/stretch-apt-verified.sh
RUN sh /usr/local/sbin/stretch-apt-verified.sh \
 && apt-get install -y --no-install-recommends libpng-dev libjpeg-dev libfreetype6-dev libzip-dev zlib1g-dev libicu-dev libxml2-dev libmcrypt-dev \
      libbz2-dev libxslt1-dev libgmp-dev
# Debian multiarch keeps gmp.h under the triplet directory; PHP 5.6's configure looks only in /usr/include.
RUN ln -s /usr/include/x86_64-linux-gnu/gmp.h /usr/include/gmp.h \
 && docker-php-ext-configure gd --with-freetype-dir=/usr --with-jpeg-dir=/usr --with-png-dir=/usr \
 && docker-php-ext-install -j4 mysqli mysql pdo_mysql gd mbstring zip bcmath calendar exif gettext intl soap sockets mcrypt bz2 xsl gmp \
 && a2enmod rewrite remoteip headers \
 && apt-get purge -y --auto-remove && rm -rf /var/lib/apt/lists/*
RUN install -d -o www-data -g www-data -m 700 /var/lib/php/sessions
COPY php.ini /usr/local/etc/php/conf.d/zz-kkisi.ini
COPY apache-kkisi.conf /etc/apache2/conf-enabled/zz-kkisi.conf
ENV TZ=Asia/Jakarta
