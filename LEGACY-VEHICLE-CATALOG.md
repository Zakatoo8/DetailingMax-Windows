# Автомобили из DetailingManager

Проверены 40 карточек и связанные с ними заказы. В карточках нет поля года выпуска, а в заказах оно заполнено нулём. Поколение определено, когда его код или номер присутствует в записи либо у модели в справочнике один подтверждённый вариант. Рестайлинги внутри поколения объединены, а годы производства могут пересекаться из-за различий между рынками.

Для 25 машин с несколькими возможными поколениями дополнительно сверены заметки, заказ-наряды, чек-листы и позиции. Например, `HS` в заказе на Duster относится к камере Teyes, а не к кузову. VIN или года выпуска, которые однозначно привязаны к этим автомобилям, в базе нет. Подтверждённое поколение можно выбрать в карточке автомобиля в разделе «Клиенты» и сохранить с исходным госномером.

| Марка и модель | Машин | Поколение по данным базы или возможные варианты |
|---|---:|---|
| BMW 3 Series | 1 | E46 указан в карточке. [Архив BMW](https://www.bmwgroup-classic.com/en/models/bmw-classics/product-description-page.ad-5-1.bmw-02-series.html) |
| BMW 5 Series | 1 | E39 указан в карточке. [Архив BMW](https://www.bmwgroup-classic.com/en/models/bmw-classics/product-description-page.ad-11-0.bmw-5-series-e39.html) |
| BYD Song Plus | 1 | I, включая рестайлинг. [Дром](https://www.drom.ru/catalog/byd/song_plus/) |
| Chevrolet Aveo | 1 | T200/T250 или T300. Написание марки в карточке повреждено, но связанные заказы содержат Chevrolet Aveo. [Дром](https://www.drom.ru/catalog/chevrolet/aveo/) |
| Chevrolet Cruze | 2 | J300 или J400. В одной карточке первая буква марки кириллическая. [Дром](https://www.drom.ru/catalog/chevrolet/cruze/) |
| Ford Focus | 1 | II или III, оба указаны в карточке. [Дром](https://www.drom.ru/catalog/ford/focus/) |
| ГАЗель NEXT | 1 | Семейство NEXT. Индекс модификации исходная запись не содержит. [Сообщение о запуске производства](https://autocomponent.info/presscenter/news/seriynoe_proizvodstvo_avtomobiley_gazel_next_startuet_na_zavode_gaz.html) |
| Haval F7 | 1 | I или II. [Дром](https://www.drom.ru/catalog/haval/f7/) |
| Honda Civic | 3 | Возможны поколения I–XI. [Дром](https://www.drom.ru/catalog/honda/civic/) |
| Hyundai Accent | 2 | X3, LC, MC, RB, YC или BN7. [Дром](https://www.drom.ru/catalog/hyundai/accent/) |
| Hyundai Avante | 1 | J, J2, XD, HD, MD, AD, CN7 или CN8. [Дром](https://www.drom.ru/catalog/hyundai/avante/) |
| Hyundai Creta | 1 | GS или SU2. [Дром](https://www.drom.ru/catalog/hyundai/creta/) |
| Hyundai Solaris | 1 | RB или HC. [Дром](https://www.drom.ru/catalog/hyundai/solaris/) |
| Kia Ceed | 1 | ED, JD или CD. [Дром](https://www.drom.ru/catalog/kia/cee~d/) |
| Kia Rio | 1 | IV указан как «Rio 4». Код кузова неизвестен. [Дром](https://www.drom.ru/catalog/kia/rio/) |
| Kia Seltos | 1 | SP2 или SP3. В 2025 году встречаются оба поколения. [Дром](https://www.drom.ru/catalog/kia/seltos/) |
| LADA Granta | 4 | I, включая рестайлинг. [Дром](https://www.drom.ru/catalog/lada/granta/) |
| LADA Niva Legend | 2 | I под названием Niva Legend с 2021 года. [Дром](https://www.drom.ru/catalog/lada/niva_legend/) |
| LADA Priora | 2 | I, включая рестайлинг. [Дром](https://www.drom.ru/catalog/lada/priora/) |
| LADA Vesta | 2 | I или обновлённая NG. [Дром](https://www.drom.ru/catalog/lada/vesta/) |
| Mitsubishi Colt | 1 | Возможны поколения I–VII. [Дром](https://www.drom.ru/catalog/mitsubishi/colt/) |
| Москвич 3 | 1 | I с 2022 года. [Московский автомобильный завод](https://moskvich.ru/news/show/Na-Moskovskom-avtomobil-nom-zavode-Moskvic-zapustili-proizvodstvo) |
| Opel Astra | 1 | J, H или K, все три указаны в карточке. [Дром](https://www.drom.ru/catalog/opel/astra/) |
| Peugeot 408 | 1 | I, II или III. [Дром](https://www.drom.ru/catalog/peugeot/408/) |
| Renault Duster | 1 | I или II, оба указаны в карточке. [Дром](https://www.drom.ru/catalog/renault/duster/) |
| Renault Megane | 1 | I–V, включая E-Tech. [Дром](https://www.drom.ru/catalog/renault/megane/) |
| SITRAK C7H | 1 | Серия C7H с 2013 года. [Sinotruk](https://www.cnhtc.com.cn/eportal/ui?pageId=272434ef1a85473592d690dadc1053fd) |
| Toyota Avensis | 1 | T220, T250 или T270. [Дром](https://www.drom.ru/catalog/toyota/avensis/) |
| Toyota Camry | 1 | XV40, XV50 или XV70, все три указаны в карточке. [Дром](https://www.drom.ru/catalog/toyota/camry/) |
| Toyota Highlander | 1 | XU20, XU40, XU50, XU70 или V. [Дром](https://www.drom.ru/catalog/toyota/highlander/) |
